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
        if (!worlds(game).contains(worldName)) throw new IOException("Select an existing Java world.");
        if (name == null || !name.toLowerCase(Locale.ROOT).endsWith(".zip") ||
            name.startsWith(".") || name.matches(".*[/\\\\].*") || name.chars().anyMatch(Character::isISOControl))
            throw new IOException("Choose a data pack ZIP file.");
        File world = new File(new File(game.getCanonicalFile(), "saves"), worldName);
        File folder = new File(world, "datapacks");
        if (!folder.equals(folder.getCanonicalFile()) || (!folder.isDirectory() && !folder.mkdir()))
            throw new IOException("Cannot open this world’s datapacks folder.");
        File destination = new File(folder, name);
        if (destination.exists()) throw new IOException("A pack with this filename is already installed.");
        File temp = File.createTempFile(".install-", ".tmp", folder);
        try {
            try (OutputStream out = new BufferedOutputStream(new FileOutputStream(temp))) {
                transfer(input, out, MAX_ARCHIVE);
            }
            validate(temp);
            Files.move(temp.toPath(), destination.toPath());
            return destination;
        } finally {
            temp.delete();
        }
    }

    private static void validate(File archive) throws IOException {
        try (ZipFile zip = new ZipFile(archive)) {
            ZipEntry meta = zip.getEntry("pack.mcmeta");
            if (meta == null || meta.isDirectory()) throw new IOException("pack.mcmeta must be at the top of the ZIP.");
            if (zip.size() > 100000) throw new IOException("Too many files in this pack.");
            boolean hasData = false;
            Set<String> names = new HashSet<>();
            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String path = entry.getName();
                if (path.startsWith("/") || path.contains("\\") || Arrays.asList(path.split("/")).contains("..") || !names.add(path))
                    throw new IOException("Invalid path or duplicate file inside pack.");
                if (!entry.isDirectory() && path.startsWith("data/") && path.indexOf('/', 5) > 5) hasData = true;
            }
            if (!hasData) throw new IOException("This ZIP has no data files under data/<namespace>/.");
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
