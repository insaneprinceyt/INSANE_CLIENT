package com.ashmeet.hyperlauncher.screens.home

import android.content.SharedPreferences
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.ashmeet.hyperbackend.authenticator.accounts.Accounts
import com.ashmeet.hyperbackend.instances.DisplayInstance
import com.ashmeet.hyperbackend.instances.Instances
import com.ashmeet.hyperlauncher.extra.*
import com.ashmeet.hyperlauncher.screens.settings.preferences.LauncherPreferences
import com.ashmeet.hyperlauncher.theme.PojavTheme
import com.ashmeet.hyperlauncher.utils.SkinUtils
import com.ashmeet.hyperlauncher.utils.translation.translatedText
import net.ashmeet.hyperlauncher.R

private val nightPanel = Color(0xEC18151C)
private val signalRed = Color(0xFFC62239)

@Composable
fun MainMenuFragmentCompose(
    onAboutClick: () -> Unit,
    onSocialMediaClick: () -> Unit,
    onCustomControlsClick: () -> Unit,
    onInstallJarClick: () -> Unit,
    onShareLogsClick: () -> Unit,
    onOpenFilesClick: () -> Unit,
    onEditProfileClick: (DisplayInstance?) -> Unit,
    onPlayClick: () -> Unit,
    onVersionSpinnerClick: () -> Unit,
    onAccountManagerClick: () -> Unit,
    onContentInstallerClick: () -> Unit = {},
    onInstanceDirectoryClick: () -> Unit = {},
    onRecordingsGalleryClick: () -> Unit = {},
    onCheckUpdates: () -> Unit = {},
    onDataPacksClick: () -> Unit = {},
) {
    val isPreview = LocalInspectionMode.current
    var launcherBgPath by remember { mutableStateOf(LauncherPreferences.PREF_LAUNCHER_BACKGROUND_PATH) }
    val hasBackground = launcherBgPath != null
    var hideActionButtons by remember { mutableStateOf(LauncherPreferences.PREF_HIDE_SIDEBAR) }

    var selectedInstance by remember {
        mutableStateOf(
            if (isPreview) null
            else try { Instances.loadSelectedInstance() } catch (_: Exception) { null }
        )
    }

    if (!isPreview) {
        DisposableEffect(Unit) {
            val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
                if (key == "hide_sidebar") {
                    hideActionButtons = LauncherPreferences.prefs.getBoolean("hide_sidebar", false)
                }
                if (key == "launcher_background_path") {
                    launcherBgPath = LauncherPreferences.prefs.getString("launcher_background_path", null)
                }
                if (key == LauncherPreferences.PREF_KEY_CURRENT_INSTANCE) {
                    selectedInstance = try { Instances.loadSelectedInstance() } catch (_: Exception) { null }
                }
            }
            LauncherPreferences.prefs.registerOnSharedPreferenceChangeListener(listener)
            onDispose {
                LauncherPreferences.prefs.unregisterOnSharedPreferenceChangeListener(listener)
            }
        }
    }

    SideEffect {
        if (!isPreview) {
            val instance = try { Instances.loadSelectedInstance() } catch (_: Exception) { null }
            if (selectedInstance != instance) {
                selectedInstance = instance
            }
        }
    }

    var currentAccount by remember {
        mutableStateOf(if (isPreview) null else Accounts.getCurrent())
    }

    DisposableEffect(Unit) {
        if (isPreview) return@DisposableEffect onDispose {}

        val accountListener = ExtraListener<Any> { _, _ ->
            currentAccount = Accounts.getCurrent()
            false
        }

        ExtraCore.addExtraListener(ExtraConstants.REFRESH_ACCOUNT_SPINNER, accountListener)

        onDispose {
            ExtraCore.removeExtraListenerFromValue(ExtraConstants.REFRESH_ACCOUNT_SPINNER, accountListener)
        }
    }

    val skinHead by SkinUtils.rememberSkinHead2D(currentAccount)

    var toolsOpen by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val isRed = context.packageName == "com.insaneclient.launcher.red"
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val viewportHeight = maxHeight
        val compact = maxWidth < 450.dp
        if (!hasBackground) {
            Image(painterResource(R.drawable.relay_night), contentDescription = null,
                modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(
            listOf(Color.Black.copy(alpha = 0.18f), Color.Transparent, Color.Black.copy(alpha = 0.70f)))))
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            Column(
                Modifier.fillMaxWidth().heightIn(min = viewportHeight).padding(if (compact) 12.dp else 18.dp),
                verticalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Surface(color = nightPanel, contentColor = Color.White, shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.weight(1f, fill = false)) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Image(painterResource(R.drawable.insane_app_foreground), null, Modifier.size(34.dp))
                            Text("INSANE CLIENT", fontSize = 14.sp, fontWeight = FontWeight.Black, maxLines = 1)
                        }
                    }
                    Spacer(Modifier.weight(0.1f))
                    Surface(onClick = onAccountManagerClick, color = nightPanel, contentColor = Color.White,
                        shape = RoundedCornerShape(12.dp), modifier = Modifier.widthIn(max = if (compact) 145.dp else 210.dp)) {
                        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 12.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            skinHead?.let { Image(it.asImageBitmap(), null, Modifier.size(26.dp), filterQuality = FilterQuality.None) }
                            Text(currentAccount?.username ?: translatedText("Accounts"), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Box {
                        Surface(onClick = { toolsOpen = true }, shape = RoundedCornerShape(12.dp), color = nightPanel) {
                            Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                                Icon(Icons.Rounded.MoreVert, translatedText("Launcher tools"), tint = Color.White)
                            }
                        }
                        DropdownMenu(expanded = toolsOpen, onDismissRequest = { toolsOpen = false }) {
                            val actions = listOf(
                                "Instances" to onVersionSpinnerClick, "Add-ons" to onContentInstallerClick,
                                "Data packs" to onDataPacksClick, "Edit profile" to { onEditProfileClick(selectedInstance) },
                                "Files" to onOpenFilesClick, "Instance directory" to onInstanceDirectoryClick,
                                "Install JAR" to onInstallJarClick, "Custom controls" to onCustomControlsClick,
                                "Recordings" to onRecordingsGalleryClick, "Share logs" to onShareLogsClick,
                                "Authorize with Discord" to {
                                    context.startActivity(android.content.Intent(context, com.ashmeet.hyperlauncher.activity.DiscordLinkActivity::class.java))
                                }, "Discord server" to onSocialMediaClick, "About" to onAboutClick
                            )
                            if (isRed) DropdownMenuItem(text = { Text(translatedText("Check for updates")) },
                                onClick = { toolsOpen = false; onCheckUpdates() })
                            actions.forEach { (label, action) ->
                                DropdownMenuItem(text = { Text(translatedText(label)) }, onClick = { toolsOpen = false; action() })
                            }
                        }
                    }
                }
                Spacer(Modifier.height(22.dp))
                Column(Modifier.widthIn(max = 352.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (!hideActionButtons) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            NightShortcut("Add-ons", onContentInstallerClick)
                            NightShortcut("Instances", onVersionSpinnerClick)
                        }
                    }
                    Surface(color = nightPanel, contentColor = Color.White, shape = RoundedCornerShape(14.dp)) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Surface(onClick = onVersionSpinnerClick, color = Color.Transparent, contentColor = Color.White) {
                                Column(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalArrangement = Arrangement.Center) {
                                    Text(selectedInstance?.versionId ?: translatedText("JAVA EDITION"),
                                        fontSize = 12.sp, color = Color(0xFFFFB6BD))
                                    Text(selectedInstance?.name?.takeIf { it.isNotBlank() } ?: stringResource(R.string.version_select_hint),
                                        fontSize = 19.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            Button(onClick = if (selectedInstance == null) onVersionSpinnerClick else onPlayClick,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp), shape = RoundedCornerShape(9.dp),
                                colors = ButtonDefaults.buttonColors(containerColor = signalRed, contentColor = Color.White)) {
                                Icon(Icons.Rounded.PlayArrow, null)
                                Text(translatedText(if (selectedInstance == null) "Choose instance" else "Play"),
                                    fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NightShortcut(label: String, action: () -> Unit) {
    Surface(onClick = action, color = nightPanel, contentColor = Color.White, shape = RoundedCornerShape(10.dp)) {
        Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
            Text(translatedText(label), fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Preview(
    showBackground = true,
    device = "spec:width=800dp,height=400dp,dpi=420",
)
@Composable
fun MainMenuRevampPreview() {
    PojavTheme {
        MainMenuFragmentCompose(
            onAboutClick = {},
            onSocialMediaClick = {},
            onCustomControlsClick = {},
            onInstallJarClick = {},
            onShareLogsClick = {},
            onOpenFilesClick = {},
            onEditProfileClick = {},
            onPlayClick = {},
            onVersionSpinnerClick = {},
            onAccountManagerClick = {},
        )
    }
}
