package com.ashmeet.hyperlauncher.utils.jre;

/** Heap budgets in MiB. Native rendering, Android and the JVM also need memory. */
public final class LaunchHeap {
    private LaunchHeap() {}

    public static int maximum(int configured, boolean automatic, int available, int addressSpace) {
        if (!automatic) return configured;
        int limit = configured;
        if (available > 0) limit = Math.min(limit, available - available / 4);
        if (addressSpace > 0) limit = Math.min(limit, addressSpace - addressSpace / 4);
        return Math.min(configured, Math.max(256, limit));
    }

    public static int initial(int maximum) {
        return Math.min(maximum, Math.max(64, Math.min(256, maximum / 4)));
    }
}
