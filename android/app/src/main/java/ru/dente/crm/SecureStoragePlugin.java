package ru.dente.crm;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.security.GeneralSecurityException;

/**
 * DenteSecureStorage — хранилище auth-токенов Android (S10).
 *
 * Замена plaintext SharedPreferences (@capacitor/preferences): токены лежат в
 * EncryptedSharedPreferences (AES-256-GCM, мастер-ключ в Android Keystore),
 * поэтому не читаются ни на рутованном устройстве, ни из дампа данных приложения.
 *
 * Контракт методов совпадает с ожиданиями TS-моста (offlineStorageBridge):
 * set({key, value}), get({key}) -> {value}, remove({key}).
 */
@CapacitorPlugin(name = "DenteSecureStorage")
public class SecureStoragePlugin extends Plugin {
    private static final String TAG = "DenteSecureStorage";
    private static final String PREFS_FILE = "dente_secure_storage";

    private SharedPreferences securePrefs;

    private synchronized SharedPreferences getPrefs(PluginCall call) {
        if (securePrefs != null) {
            return securePrefs;
        }
        Context context = ctx.getContext();
        try {
            MasterKey masterKey = new MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build();
            securePrefs = EncryptedSharedPreferences.create(
                    context,
                    PREFS_FILE,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            );
            return securePrefs;
        } catch (GeneralSecurityException | IOException e) {
            // Типичный сценарий: повреждённый Keystore после ресета/переноса
            // устройства. Уничтожаем нечитаемый файл и пересоздаём хранилище;
            // протухшие токены всё равно были бы перезапрошены (401 -> re-login).
            Log.e(TAG, "EncryptedSharedPreferences init failed, resetting prefs file", e);
            if (deletePrefsFileQuietly(context)) {
                try {
                    MasterKey masterKey = new MasterKey.Builder(context)
                            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                            .build();
                    securePrefs = EncryptedSharedPreferences.create(
                            context,
                            PREFS_FILE,
                            masterKey,
                            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
                    );
                    return securePrefs;
                } catch (GeneralSecurityException | IOException retryErr) {
                    Log.e(TAG, "EncryptedSharedPreferences re-init failed", retryErr);
                    call.reject("SECURE_STORAGE_INIT_FAILED", retryErr.getMessage());
                    return null;
                }
            }
            call.reject("SECURE_STORAGE_INIT_FAILED", e.getMessage());
            return null;
        }
    }

    private boolean deletePrefsFileQuietly(Context context) {
        try {
            File prefsFile = new File(context.getApplicationInfo().dataDir,
                    "shared_prefs/" + PREFS_FILE + ".xml");
            return !prefsFile.exists() || prefsFile.delete();
        } catch (RuntimeException e) {
            Log.e(TAG, "Failed to delete corrupted prefs file", e);
            return false;
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || key.isEmpty()) {
            call.reject("KEY_REQUIRED");
            return;
        }
        SharedPreferences prefs = getPrefs(call);
        if (prefs == null) {
            return;
        }
        prefs.edit().putString(key, value == null ? "" : value).apply();
        call.resolve();
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("KEY_REQUIRED");
            return;
        }
        SharedPreferences prefs = getPrefs(call);
        if (prefs == null) {
            return;
        }
        JSObject result = new JSObject();
        result.put("value", prefs.getString(key, null));
        call.resolve(result);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("KEY_REQUIRED");
            return;
        }
        SharedPreferences prefs = getPrefs(call);
        if (prefs == null) {
            return;
        }
        prefs.edit().remove(key).apply();
        call.resolve();
    }
}
