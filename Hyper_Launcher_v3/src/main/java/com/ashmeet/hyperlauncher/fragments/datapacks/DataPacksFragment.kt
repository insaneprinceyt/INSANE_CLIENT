package com.ashmeet.hyperlauncher.fragments.datapacks

import android.os.Bundle
import android.provider.OpenableColumns
import android.view.*
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import androidx.fragment.app.Fragment
import com.ashmeet.hyperbackend.instances.Instances
import com.ashmeet.hyperlauncher.theme.PojavTheme
import com.ashmeet.hyperlauncher.utils.HyperUtils
import kotlinx.coroutines.*
import java.io.IOException

class DataPacksFragment : Fragment() {
    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, state: Bundle?) =
        ComposeView(requireContext()).apply {
            setContent { PojavTheme {
                val scope = rememberCoroutineScope()
                val game = remember { Instances.loadSelectedInstance()?.gameDirectory }
                var worlds by remember { mutableStateOf<List<String>>(emptyList()) }
                var chosen by rememberSaveable { mutableStateOf("") }
                var status by rememberSaveable { mutableStateOf("") }
                var busy by remember { mutableStateOf(false) }
                val url = arguments?.getString("url")
                val textureName = arguments?.getString("textureName")
                val files = context.contentResolver
                val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null && game != null && !busy) {
                        val world = chosen
                        busy = true
                        status = "Installing…"
                        scope.launch {
                            try {
                                val pack = withContext(Dispatchers.IO) {
                                    val name = files.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                                        if (it.moveToFirst()) it.getString(0) else null
                                    }
                                    val input = files.openInputStream(uri) ?: throw IOException("Cannot read this ZIP.")
                                    input.use { DataPacks.install(game, world, name, it) }
                                }
                                status = "Installed ${pack.name} in $world. Reopen the world to load it."
                            } catch (e: CancellationException) { throw e }
                            catch (e: Exception) { status = e.localizedMessage ?: "Could not install this pack." }
                            finally { busy = false }
                        }
                    }
                }
                LaunchedEffect(game) {
                    try {
                        worlds = withContext(Dispatchers.IO) { game?.let { DataPacks.worlds(it) }.orEmpty() }
                        if (chosen !in worlds) chosen = worlds.firstOrNull().orEmpty()
                    } catch (e: IOException) { status = e.message.orEmpty() }
                }
                Surface(Modifier.fillMaxSize()) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(20.dp), verticalArrangement=Arrangement.spacedBy(10.dp)) {
                        TextButton(enabled=!busy, onClick={ HyperUtils.removeCurrentFragment(requireActivity()) }) { Text("‹ Back") }
                        Text("Data packs", style=MaterialTheme.typography.headlineMedium)
                        Text(if (url == null) "Close Minecraft, select a world, then choose a ZIP for its Minecraft version."
                             else "Close Minecraft and choose a world for ${arguments?.getString("title")}.")
                        if (textureName != null) Text("Also installs and enables $textureName for this instance.")
                        if (worlds.isEmpty()) Text("Select a Java instance with a saved world to install a pack.")
                        worlds.forEach { name ->
                            FilterChip(selected=chosen==name, enabled=!busy, onClick={ chosen=name; status="" }, label={Text(name)})
                        }
                        if (url == null) {
                            Button(enabled=chosen in worlds && !busy, onClick={ picker.launch(arrayOf("*/*")) }) { Text("Choose data pack ZIP") }
                        } else {
                            Button(enabled=chosen in worlds && !busy, onClick={
                                if (game == null || game.absolutePath != arguments?.getString("gameDirectory")) {
                                    status = "The selected instance changed. Select the pack again."
                                } else {
                                    val world = chosen
                                    val filename = arguments?.getString("filename")
                                    val checksum = arguments?.getString("sha512")
                                    busy = true
                                    status = "Downloading and checking the pack…"
                                    scope.launch {
                                        try {
                                            val pack = withContext(Dispatchers.IO) {
                                                val data = DataPacks.installDownload(game, world, filename, url, checksum)
                                                if (textureName != null) DataPacks.installTextures(game, textureName,
                                                    requireArguments().getString("textureUrl"), requireArguments().getString("textureHash"))
                                                data
                                            }
                                            status = if (textureName == null) "Installed ${pack.name} in $world. Reopen the world to load it."
                                            else "Data pack ready in $world. Matching textures enabled. Start Minecraft to load both."
                                        } catch (e: CancellationException) { throw e }
                                        catch (e: Exception) { status = e.localizedMessage ?: "Download failed. Try again." }
                                        finally { busy = false }
                                    }
                                }
                            }) { Text("Install in selected world") }
                        }
                        if (status.isNotEmpty()) Text(status)
                    }
                }
            } }
        }
}
