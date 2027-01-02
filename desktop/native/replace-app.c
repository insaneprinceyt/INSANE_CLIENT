#include <stdio.h>

// Both bundles are staged on the same volume. A failed swap leaves both intact.
int main(int argc, char **argv) {
    if (argc != 3) return 2;
    if (renamex_np(argv[1], argv[2], RENAME_SWAP) != 0) {
        perror("Could not replace the installed INSANE CLIENT app");
        return 1;
    }
    return 0;
}
