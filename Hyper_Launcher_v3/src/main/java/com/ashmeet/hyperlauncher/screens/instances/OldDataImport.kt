package com.ashmeet.hyperlauncher.screens.instances

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract as Docs
import android.provider.DocumentsContract.Document as Doc
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.*
import java.io.File
import java.nio.file.Files

private data class Entry(val id: String, val name: String, val dir: Boolean, val size: Long?)

private class OldDataImport(
    val resolver: ContentResolver, val tree: Uri, val game: File, val privateDir: File
) {
    private val folders = setOf("saves", "mods", "resourcepacks", "shaderpacks", "skins", "capes")
    private val root = Docs.getTreeDocumentId(tree)
    private var budget = 150000
    private var copied = 0
    private var skipped = 0
    private val cols = arrayOf(Doc.COLUMN_DOCUMENT_ID, Doc.COLUMN_DISPLAY_NAME, Doc.COLUMN_MIME_TYPE, Doc.COLUMN_SIZE)

    private fun read(uri: Uri): List<Entry> {
        val rows = mutableListOf<Entry>()
        checkNotNull(resolver.query(uri, cols, null, null, null)).use { c ->
            while (c.moveToNext()) {
                val name = c.getString(1)
                check(--budget >= 0 && name.isNotBlank() && name !in listOf(".", "..") &&
                    name.none { it == '/' || it == '\\' || it.isISOControl() })
                rows.add(Entry(c.getString(0), name, c.getString(2) == Doc.MIME_TYPE_DIR,
                    if (c.isNull(3)) null else c.getLong(3).takeIf { it >= 0 }))
            }
            check(!c.extras.getBoolean(Docs.EXTRA_LOADING) && c.extras.getString(Docs.EXTRA_ERROR) == null)
        }
        return rows
    }

    private fun children(id: String) = read(Docs.buildChildDocumentsUriUsingTree(tree, id))
    private fun uri(id: String) = Docs.buildDocumentUriUsingTree(tree, id)

    private suspend fun copy(item: Entry, target: File, depth: Int) {
        currentCoroutineContext().ensureActive()
        check(depth < 64)
        if (item.dir) {
            check(target.mkdir())
            for (child in children(item.id)) copy(child, File(target, child.name), depth + 1)
        } else {
            check(target.createNewFile())
            val stream = checkNotNull(resolver.openInputStream(uri(item.id)))
            stream.use { input ->
                target.outputStream().use { out ->
                    val buf = ByteArray(65536)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                    }
                }
            }
            item.size?.let { check(target.length() == it) }
        }
    }

    private suspend fun install(item: Entry, folder: String) {
        val base = if (folder in setOf("skins", "capes")) privateDir else game
        val parent = if (folder.isEmpty()) base else File(base, folder)
        if (folder.isNotEmpty()) check(parent.canonicalFile == File(base.canonicalFile, folder))
        check(parent.isDirectory || parent.mkdirs())
        val dest = File(parent, item.name)
        if (dest.exists()) { skipped++; return }
        val stage = Files.createTempDirectory(parent.toPath(), ".insane-import-").toFile()
        try {
            val temp = File(stage, "payload")
            copy(item, temp, 0)
            if (folder == "saves") check(File(temp, "level.dat").isFile)
            Files.move(temp.toPath(), dest.toPath())
            copied++
        } finally {
            stage.deleteRecursively()
        }
    }

    private suspend fun category(folder: Entry) {
        for (item in children(folder.id)) {
            val allowed = when (folder.name) {
                "saves" -> item.dir && children(item.id).any { it.name == "level.dat" && !it.dir }
                "mods" -> !item.dir && item.name.endsWith(".jar", true)
                "skins", "capes" -> !item.dir && item.name.endsWith(".png", true)
                else -> item.dir || item.name.endsWith(".zip", true)
            }
            if (allowed) install(item, folder.name)
        }
    }

    suspend fun run(): String {
        val selected = read(uri(root)).single()
        if (selected.name in folders) category(selected)
        else {
            val items = children(root)
            if (items.any { it.name == "level.dat" && !it.dir }) install(selected, "saves")
            else for (item in items) {
                if (item.dir && item.name in folders) category(item)
                if (!item.dir && item.name == "options.txt") install(item, "")
            }
        }
        return if (copied + skipped == 0) "No supported data here. Choose the old instance folder, shared_dir, .minecraft or saves."
        else "Copied $copied items. Skipped $skipped existing items. Green was left unchanged."
    }
}

@Composable
internal fun rememberOldDataImport(game: File?, refresh: () -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        if (tree != null && game != null) scope.launch {
            state = "busy"
            try {
                state = withContext(Dispatchers.IO) {
                    OldDataImport(context.contentResolver, tree, game, context.filesDir).run()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                state = "Import stopped. Check folder access and free space. Completed copies remain. You can retry."
            }
            refresh()
        }
    }
    val busy = state == "busy"
    val start = state == "start"
    if (state.isNotEmpty()) AlertDialog(
        onDismissRequest = { if (!busy) state = "" },
        title = { Text("Import Old Data") },
        text = {
            Text(when {
                busy -> "Copying… Keep this screen open."
                start -> "Close Minecraft. In Files, choose INSANE CLIENT (Debug) 2.2.4 → shared_dir → Use this folder. For a separate instance, choose its folder under instances instead. You can also choose a backup folder.\n\nCopies worlds, mods, packs, shaders and options.txt into this instance. Accessible skins and capes folders go to your library. Existing names are skipped. Only use trusted mods."
                else -> state
            }, Modifier.verticalScroll(rememberScrollState()))
        },
        confirmButton = {
            if (!busy) TextButton(onClick = { state = ""; if (start) picker.launch(null) }) {
                Text(if (start) "Choose folder" else "OK")
            }
        },
        dismissButton = { if (start) TextButton(onClick = { state = "" }) { Text("Cancel") } }
    )
    return { state = if (game != null) "start" else "Create or select a Minecraft instance on the home screen first. Then return here to import." }
}
