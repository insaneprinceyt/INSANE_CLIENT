package com.ashmeet.hyperlauncher.utils;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;

public final class InstanceBrowserTest {
    private static int checks;
    private static void check(boolean value, String message) {
        checks++;
        if (!value) throw new AssertionError(message);
    }
    private static void unreadable(File directory, File root) throws IOException {
        try {
            InstanceBrowser.readDirectory(directory, root);
            throw new AssertionError("Unreadable path was reported as empty: " + directory);
        } catch (IOException expected) { checks++; }
    }
    public static void main(String[] args) throws Exception {
        check(InstanceBrowser.matches("My World", "fabric-loader-0.19.2-1.21.11", "  world  "), "Trimmed name search");
        check(InstanceBrowser.matches("My World", "fabric-loader-0.19.2-1.21.11", "1.21.11"), "Version search");
        check(InstanceBrowser.matches("My World", "fabric-loader-0.19.2-1.21.11", "FABRIC"), "Case-insensitive version ID");
        check(!InstanceBrowser.matches("My World", "1.21.11", "1.20"), "No false version match");
        check(InstanceBrowser.matches(null, null, "  "), "Blank query matches all");
        check(!InstanceBrowser.matches(null, null, "missing"), "Null metadata is safe");
        check(InstanceBrowser.matches("INSANE", null, "insane"), "Name-only instance");
        Path root = Files.createTempDirectory("insane-instance-browser-");
        try {
            File base = root.toFile();
            check(InstanceBrowser.readDirectory(base, base).length == 0, "Existing empty directory");
            for (String name : new String[]{"mods", "saves", "resourcepacks", "shaderpacks"}) {
                File optional = new File(base, name);
                check(InstanceBrowser.readDirectory(optional, base).length == 0, "Missing optional folder: " + name);
                check(!optional.exists(), "Browsing must not create " + name);
            }
            Path saves = Files.createDirectory(root.resolve("saves"));
            Path world = Files.createDirectory(saves.resolve("My World"));
            Files.write(world.resolve("level.dat"), new byte[]{1, 2, 3});
            check(InstanceBrowser.readDirectory(saves.toFile(), base).length == 1, "List existing world");
            unreadable(saves.resolve("Removed World").toFile(), base);
            unreadable(root.resolve("unknown").toFile(), base);
            unreadable(world.resolve("level.dat").toFile(), base);
            unreadable(root.resolve("missing-root/mods").toFile(), root.resolve("missing-root").toFile());
            check(Files.size(world.resolve("level.dat")) == 3, "World data preserved");
            Path blocked = Files.createDirectory(root.resolve("blocked"));
            if (blocked.toFile().setReadable(false, false)) {
                try {
                    if (!blocked.toFile().canRead()) unreadable(blocked.toFile(), base);
                } finally { blocked.toFile().setReadable(true, true); }
            }
            if (base.setExecutable(false, false)) {
                try {
                    if (!base.canExecute()) unreadable(new File(base, "shaderpacks"), base);
                } finally { base.setExecutable(true, true); }
            }
        } finally {
            try (java.util.stream.Stream<Path> paths = Files.walk(root)) {
                paths.sorted(Comparator.reverseOrder()).forEach(path -> path.toFile().delete());
            }
        }
        System.out.println("Instance browser: " + checks + " checks passed.");
    }
}
