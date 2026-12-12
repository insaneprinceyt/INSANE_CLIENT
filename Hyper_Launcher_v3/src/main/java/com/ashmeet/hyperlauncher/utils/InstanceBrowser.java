package com.ashmeet.hyperlauncher.utils;

import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.Locale;

/** Read-only rules shared by the instance and file browsers. */
public final class InstanceBrowser {
    private InstanceBrowser() { }

    public static boolean matches(String name, String versionId, String query) {
        String needle = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        return needle.isEmpty()
                || name != null && name.toLowerCase(Locale.ROOT).contains(needle)
                || versionId != null && versionId.toLowerCase(Locale.ROOT).contains(needle);
    }

    public static File[] readDirectory(File directory, File instanceRoot) throws IOException {
        // Add-on folders need not exist before the first install. Do not create them
        // while browsing, or hide a removed world/unreadable directory as empty.
        if (!directory.exists() && instanceRoot != null && instanceRoot.isDirectory()
                && instanceRoot.canRead() && instanceRoot.canExecute()
                && instanceRoot.getCanonicalFile().equals(directory.getCanonicalFile().getParentFile())
                && Arrays.asList("mods", "saves", "resourcepacks", "shaderpacks").contains(directory.getName())) {
            return new File[0];
        }
        File[] files = directory.listFiles();
        if (files == null) throw new IOException("The selected folder could not be read.");
        return files;
    }
}
