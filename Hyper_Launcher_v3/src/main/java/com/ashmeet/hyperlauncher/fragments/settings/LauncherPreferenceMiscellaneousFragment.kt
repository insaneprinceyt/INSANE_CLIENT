package com.ashmeet.hyperlauncher.fragments.settings

import android.Manifest
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.compose.runtime.remember
import com.ashmeet.hyperbackend.instances.Instances
import net.ashmeet.hyperlauncher.R
import com.ashmeet.hyperlauncher.screens.settings.preferences.LauncherPreferences
import com.ashmeet.hyperlauncher.screens.settings.MiscSettingsScreen
import com.ashmeet.hyperlauncher.theme.PojavTheme
import com.ashmeet.hyperlauncher.screens.instances.rememberOldDataImport

class LauncherPreferenceMiscellaneousFragment : Fragment(), SharedPreferences.OnSharedPreferenceChangeListener {

    private var mIsMicPermissionGranted by mutableStateOf(false)

    private val mRecordAudioPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { isGranted ->
        mIsMicPermissionGranted = isGranted
        if (!isGranted) {
            Toast.makeText(requireContext(), R.string.notification_permission_toast, Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        mIsMicPermissionGranted = ContextCompat.checkSelfPermission(requireContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        return ComposeView(requireContext()).apply {
            setContent {
                PojavTheme {
                    val destination = remember { Instances.loadSelectedInstance()?.gameDirectory }
                    val importData = rememberOldDataImport(destination) {}
                    MiscSettingsScreen(
                        onBack = { requireActivity().onBackPressedDispatcher.onBackPressed() },
                        isMicrophonePermissionGranted = mIsMicPermissionGranted,
                        onMicrophoneAccessClick = {
                            mRecordAudioPermission.launch(Manifest.permission.RECORD_AUDIO)
                        },
                        onCheckUpdates = { com.ashmeet.hyperlauncher.activity.RedUpdates.check(requireActivity(), true) },
                        onRunDataMigrationClick = importData
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        LauncherPreferences.DEFAULT_PREF?.registerOnSharedPreferenceChangeListener(this)
    }

    override fun onPause() {
        LauncherPreferences.DEFAULT_PREF?.unregisterOnSharedPreferenceChangeListener(this)
        super.onPause()
    }

    override fun onSharedPreferenceChanged(sharedPreferences: SharedPreferences?, key: String?) {
        LauncherPreferences.loadPreferences(context)
    }
}
