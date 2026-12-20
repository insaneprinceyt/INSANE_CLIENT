package com.ashmeet.hyperlauncher.fragments.datapacks;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

final class DataPacks {
    private static final long MAX_ARCHIVE = 256L << 20;

    static List<String> worlds(File game) throws IOException {
        File saves = new File(game.getCanonicalFile(), "saves");
        if (!saves.equals(saves.getCanonicalFile())) throw new IOException("Unexpected saves folder.");
        if (!saves.exists()) return Collections.emptyList();
        File[] folders = saves.listFiles();
        if (folders == null) throw new IOException("Cannot read this instance’s saves.");
        List<String> result = new ArrayList<>();
        for (File folder : folders) {
            if (folder.equals(folder.getCanonicalFile()) && new File(folder, "level.dat").isFile())
                result.add(folder.getName());
        }
        result.sort(String.CASE_INSENSITIVE_ORDER);
        return result;
    }

    static File install(File game, String worldName, String name, InputStream input) throws IOException {
        File target = destination(worldFolder(game, worldName), name);
        if (target.exists()) throw new IOException("A pack with this filename is already installed.");
        return writePack(target, input, null, false);
    }

    static File installDownload(File game, String world, String name, String address, String sha512) throws IOException {
        File folder = worldFolder(game, world);
        return installRemote(folder, name, address, sha512, false);
    }

    static synchronized void installTextures(File game, String name, String address, String sha512) throws IOException {
        File root = game.getCanonicalFile();
        File folder = new File(root, "resourcepacks");
        File pack = installRemote(folder, name, address, sha512, true);
        enableTextures(root, "file/" + pack.getName());
    }

    private static File worldFolder(File game, String world) throws IOException {
        if (!worlds(game).contains(world)) throw new IOException("Select an existing Java world.");
        return new File(new File(new File(game.getCanonicalFile(), "saves"), world), "datapacks");
    }

    private static File destination(File folder, String name) throws IOException {
        if (name == null || !name.toLowerCase(Locale.ROOT).endsWith(".zip") || name.startsWith(".") ||
            name.contains("/") || name.contains("\\") || name.chars().anyMatch(Character::isISOControl))
            throw new IOException("Choose a pack ZIP file.");
        if (!folder.equals(folder.getCanonicalFile()) || (!folder.isDirectory() && !folder.mkdir()))
            throw new IOException("Cannot open " + folder.getName() + ".");
        File target = new File(folder, name);
        if (!target.equals(target.getCanonicalFile())) throw new IOException("Unexpected pack path.");
        return target;
    }

    private static File installRemote(File folder, String name, String address, String sha512, boolean textures) throws IOException {
        java.net.URL url = new java.net.URL(address);
        if (!"https".equals(url.getProtocol()) || !"cdn.modrinth.com".equals(url.getHost()) ||
            url.getPort() != -1 || url.getUserInfo() != null || !url.getPath().startsWith("/data/") ||
            sha512 == null || !sha512.matches("[a-fA-F0-9]{128}"))
            throw new IOException("Invalid Modrinth file details.");
        File target = destination(folder, name);
        if (target.exists()) {
            if (!target.isFile() || !sha512.equalsIgnoreCase(checksum(target)))
                throw new IOException("A different file already exists: " + name);
            return target;
        }
        java.net.HttpURLConnection connection = (java.net.HttpURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) throw new IOException("Modrinth download failed. Try again.");
            try (InputStream stream = connection.getInputStream()) { return writePack(target, stream, sha512, textures); }
        } finally { connection.disconnect(); }
    }

    private static String checksum(File file) throws IOException {
        java.security.MessageDigest digest;
        try { digest = java.security.MessageDigest.getInstance("SHA-512"); }
        catch (java.security.NoSuchAlgorithmException error) { throw new IOException(error); }
        if (file.length() > MAX_ARCHIVE) throw new IOException("Pack exceeds the size limit.");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            for (int count; (count = in.read(buffer)) != -1;) digest.update(buffer, 0, count);
        }
        return String.format(Locale.ROOT, "%0128x", new java.math.BigInteger(1, digest.digest()));
    }

    private static File writePack(File target, InputStream input, String sha512, boolean textures) throws IOException {
        File temp = File.createTempFile(".install-", ".tmp", target.getParentFile());
        try {
            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(temp))) { transfer(input, out, MAX_ARCHIVE); }
            if (sha512 != null && !sha512.equalsIgnoreCase(checksum(temp))) throw new IOException("Download verification failed. Try again.");
            validate(temp, textures);
            Files.move(temp.toPath(), target.toPath());
            return target;
        } finally { temp.delete(); }
    }

    private static void enableTextures(File root, String id) throws IOException {
        File options = new File(root, "options.txt");
        if (!options.equals(options.getCanonicalFile())) throw new IOException("Unexpected options file.");
        List<String> lines = options.exists() ? Files.readAllLines(options.toPath(), StandardCharsets.UTF_8) : new ArrayList<>();
        int index = 0;
        while (index < lines.size() && !lines.get(index).startsWith("resourcePacks:")) index++;
        com.google.gson.JsonArray selected;
        try {
            selected = index == lines.size() ? new com.google.gson.JsonArray() :
                JsonParser.parseString(lines.get(index).substring("resourcePacks:".length())).getAsJsonArray();
        } catch (RuntimeException error) {
            throw new IOException("Textures installed. Enable them in Minecraft → Options → Resource Packs.");
        }
        if (selected.contains(new com.google.gson.JsonPrimitive(id))) return;
        selected.add(id);
        String setting = "resourcePacks:" + selected;
        if (index < lines.size()) lines.set(index, setting); else lines.add(setting);
        File temp = File.createTempFile(".options-", ".tmp", root);
        try {
            Files.write(temp.toPath(), lines, StandardCharsets.UTF_8);
            Files.move(temp.toPath(), options.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE,
                java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } finally { temp.delete(); }
    }

    private static void validate(File archive, boolean textures) throws IOException {
        try (ZipFile zip = new ZipFile(archive)) {
            ZipEntry meta = zip.getEntry("pack.mcmeta");
            if (meta == null || meta.isDirectory()) throw new IOException("pack.mcmeta must be at the top of the ZIP.");
            if (zip.size() > 100000) throw new IOException("Too many files in this pack.");
            String contentPath = textures ? "assets/" : "data/";
            boolean hasContent = false;
            Set<String> names = new HashSet<>();
            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String path = entry.getName();
                if (path.startsWith("/") || path.contains("\\") || Arrays.asList(path.split("/")).contains("..") || !names.add(path))
                    throw new IOException("Invalid path or duplicate file inside pack.");
                if (!entry.isDirectory() && path.startsWith(contentPath) &&
                    path.indexOf('/', contentPath.length()) > contentPath.length()) hasContent = true;
            }
            if (!hasContent) throw new IOException("This ZIP has no files under " + contentPath + "<namespace>/.");
            ByteArrayOutputStream json = new ByteArrayOutputStream();
            try (InputStream stream = zip.getInputStream(meta)) { transfer(stream, json, 1024 * 1024); }
            try {
                JsonObject pack = new JsonParser().parse(new String(json.toByteArray(), StandardCharsets.UTF_8))
                    .getAsJsonObject().getAsJsonObject("pack");
                if (pack == null || !(pack.has("pack_format") || (pack.has("min_format") && pack.has("max_format"))))
                    throw new IOException("Missing data pack format in pack.mcmeta.");
            } catch (RuntimeException invalid) { throw new IOException("Invalid pack.mcmeta."); }
        } catch (java.util.zip.ZipException invalid) { throw new IOException("Invalid ZIP file."); }
    }

    private static void transfer(InputStream in, OutputStream out, long max) throws IOException {
        byte[] buf = new byte[65536];
        long size = 0;
        for (int count; (count = in.read(buf)) != -1;) {
            size += count;
            if (size > max) throw new IOException("File exceeds the size limit.");
            out.write(buf, 0, count);
        }
    }
}
