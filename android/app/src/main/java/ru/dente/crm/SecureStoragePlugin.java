package ru.dente.crm;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Log;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * DenteSecureStorage — изолированное защищённое хранилище Android (S10 + Audit35-RO).
 *
 * - Auth-токены (`dente_sec_*`, `fcm_device_token`, ...): EncryptedSharedPreferences
 *   (AES-256-GCM, мастер-ключ в Android Keystore). При сбое Keystore файл
 *   карантинится в `.corrupt.bak`, а не уничтожается молча.
 * - Крупные офлайн-черновики и фото (`dente_mobile_draft_*`): отдельные зашифрованные
 *   бинарные файлы в `context.getFilesDir()/dente_secure_drafts/<sha256(key)>.bin`
 *   (AES-256-GCM через Android Keystore, атомарная запись через `.tmp` + `fsync`).
 *   При сбое расшифровки/Keystore пользовательские файлы НИКОГДА не удаляются молча.
 *
 * Контракт методов совпадает с TS-мостом (offlineStorageBridge):
 * set({key, value}), get({key}) -> {value}, remove({key}).
 */
@CapacitorPlugin(name = "DenteSecureStorage")
public class SecureStoragePlugin extends Plugin {
    private static final String TAG = "DenteSecureStorage";
    private static final String PREFS_FILE = "dente_secure_storage";
    private static final String DRAFTS_DIR_NAME = "dente_secure_drafts";
    private static final String DRAFT_KEY_PREFIX = "dente_mobile_draft_";
    private static final String DRAFT_KEYSTORE_ALIAS = "dente_draft_aes256_gcm_v1";
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";
    private static final int GCM_TAG_LENGTH_BITS = 128;
    private static final int MAX_DRAFT_BYTES = 64 * 1024 * 1024;
    private static final int IO_BUFFER_SIZE = 8192;

    private SharedPreferences securePrefs;

    private boolean isDraftKey(String key) {
        return key.startsWith(DRAFT_KEY_PREFIX);
    }

    private boolean isValidKey(String key) {
        if (key == null || key.isEmpty()) {
            return false;
        }
        if (key.indexOf('\0') >= 0 || key.indexOf('\r') >= 0 || key.indexOf('\n') >= 0) {
            return false;
        }
        return !key.contains("..");
    }

    private synchronized SharedPreferences createEncryptedPrefs(Context context)
            throws GeneralSecurityException, IOException {
        MasterKey masterKey = new MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build();
        return EncryptedSharedPreferences.create(
                context,
                PREFS_FILE,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        );
    }

    private synchronized SharedPreferences tryGetPrefsReadOnly(Context context) {
        if (securePrefs != null) {
            return securePrefs;
        }
        try {
            securePrefs = createEncryptedPrefs(context);
            return securePrefs;
        } catch (GeneralSecurityException | IOException e) {
            Log.e(TAG, "EncryptedSharedPreferences unavailable during legacy draft check (preserving files)", e);
            return null;
        }
    }

    private synchronized SharedPreferences getPrefs(PluginCall call) {
        if (securePrefs != null) {
            return securePrefs;
        }
        Context context = getContext();
        try {
            securePrefs = createEncryptedPrefs(context);
            return securePrefs;
        } catch (GeneralSecurityException | IOException e) {
            Log.e(TAG, "EncryptedSharedPreferences init failed, quarantining token prefs file", e);
            if (quarantinePrefsFileQuietly(context)) {
                try {
                    securePrefs = createEncryptedPrefs(context);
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

    /**
     * Moves unreadable token prefs XML to a single `.corrupt.bak` quarantine copy instead
     * of permanently deleting ciphertext (in case an unmigrated install still held drafts).
     */
    private boolean quarantinePrefsFileQuietly(Context context) {
        try {
            File prefsFile = new File(context.getApplicationInfo().dataDir,
                    "shared_prefs/" + PREFS_FILE + ".xml");
            if (Files.isSymbolicLink(prefsFile.toPath())) {
                Log.e(TAG, "Refusing to touch symlinked prefs file");
                return false;
            }
            if (!prefsFile.exists()) {
                return true;
            }
            File quarantineFile = new File(context.getApplicationInfo().dataDir,
                    "shared_prefs/" + PREFS_FILE + ".xml.corrupt.bak");
            if (quarantineFile.exists() && !quarantineFile.delete()) {
                Log.e(TAG, "Failed to rotate previous quarantine prefs backup");
                return false;
            }
            return prefsFile.renameTo(quarantineFile);
        } catch (RuntimeException e) {
            Log.e(TAG, "Failed to quarantine corrupted prefs file", e);
            return false;
        }
    }

    private String sha256Hex(String input) throws NoSuchAlgorithmException {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(Character.forDigit((b >> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }

    private File resolveDraftFile(Context context, String key, String suffix)
            throws IOException, NoSuchAlgorithmException, SecurityException {
        File draftsDir = new File(context.getFilesDir(), DRAFTS_DIR_NAME);
        if (!draftsDir.exists() && !draftsDir.mkdirs()) {
            throw new IOException("Failed to create encrypted drafts directory");
        }
        if (Files.isSymbolicLink(draftsDir.toPath())) {
            throw new SecurityException("Refusing symlinked drafts directory");
        }
        String fileName = sha256Hex(key) + suffix;
        File target = new File(draftsDir, fileName);
        String dirCanonical = draftsDir.getCanonicalPath() + File.separator;
        String targetCanonical = target.getCanonicalPath();
        if (!targetCanonical.startsWith(dirCanonical)) {
            throw new SecurityException("Draft path escaped storage root");
        }
        if (Files.isSymbolicLink(target.toPath())) {
            throw new SecurityException("Refusing symlinked draft file");
        }
        return target;
    }

    private synchronized SecretKey getOrCreateDraftSecretKey() throws GeneralSecurityException, IOException {
        KeyStore keyStore = KeyStore.getInstance(ANDROID_KEYSTORE);
        keyStore.load(null);
        KeyStore.Entry entry = keyStore.getEntry(DRAFT_KEYSTORE_ALIAS, null);
        if (entry instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
        }
        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                DRAFT_KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    private synchronized void writeEncryptedDraftFile(Context context, String key, String value)
            throws GeneralSecurityException, IOException {
        File target = resolveDraftFile(context, key, ".bin");
        File tmpFile = resolveDraftFile(context, key, ".bin.tmp");

        SecretKey secretKey = getOrCreateDraftSecretKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        // Android Keystore requires Keystore-generated random IV when randomizedEncryptionRequired=true.
        cipher.init(Cipher.ENCRYPT_MODE, secretKey);
        byte[] iv = cipher.getIV();
        if (iv == null || iv.length == 0 || iv.length > 127) {
            throw new GeneralSecurityException("Unexpected GCM IV length");
        }
        byte[] plaintext = (value == null ? "" : value).getBytes(StandardCharsets.UTF_8);
        if (plaintext.length > MAX_DRAFT_BYTES) {
            throw new IOException("Draft payload exceeds safety limit");
        }
        byte[] ciphertext = cipher.doFinal(plaintext);

        boolean committed = false;
        try {
            try (FileOutputStream fos = new FileOutputStream(tmpFile, false)) {
                fos.write(iv.length & 0xFF);
                fos.write(iv);
                fos.write(ciphertext);
                fos.flush();
                fos.getFD().sync();
            }
            if (!tmpFile.renameTo(target)) {
                throw new IOException("Atomic rename of encrypted draft failed");
            }
            committed = true;
        } finally {
            if (!committed && tmpFile.exists() && !Files.isSymbolicLink(tmpFile.toPath())) {
                if (!tmpFile.delete()) {
                    Log.w(TAG, "Failed to clean up temporary draft file after write error");
                }
            }
        }
    }

    private synchronized String readEncryptedDraftFile(Context context, String key)
            throws GeneralSecurityException, IOException {
        File target = resolveDraftFile(context, key, ".bin");
        if (!target.exists()) {
            return null;
        }
        long length = target.length();
        if (length <= 2 || length > MAX_DRAFT_BYTES + 1024) {
            throw new IOException("Encrypted draft file size out of range");
        }

        ByteArrayOutputStream buffer = new ByteArrayOutputStream((int) length);
        byte[] chunk = new byte[IO_BUFFER_SIZE];
        try (FileInputStream fis = new FileInputStream(target)) {
            int read;
            int total = 0;
            while ((read = fis.read(chunk)) != -1) {
                total += read;
                if (total > MAX_DRAFT_BYTES + 1024) {
                    throw new IOException("Encrypted draft exceeded maximum read size");
                }
                buffer.write(chunk, 0, read);
            }
        }

        byte[] raw = buffer.toByteArray();
        int ivLen = raw[0] & 0xFF;
        if (ivLen == 0 || ivLen > 127 || raw.length <= 1 + ivLen) {
            throw new GeneralSecurityException("Corrupted encrypted draft header");
        }
        byte[] iv = new byte[ivLen];
        System.arraycopy(raw, 1, iv, 0, ivLen);
        int cipherLen = raw.length - 1 - ivLen;
        byte[] ciphertext = new byte[cipherLen];
        System.arraycopy(raw, 1 + ivLen, ciphertext, 0, cipherLen);

        SecretKey secretKey = getOrCreateDraftSecretKey();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv));
        byte[] plaintext = cipher.doFinal(ciphertext);
        return new String(plaintext, StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (!isValidKey(key)) {
            call.reject("KEY_REQUIRED");
            return;
        }
        Context context = getContext();
        if (isDraftKey(key)) {
            try {
                writeEncryptedDraftFile(context, key, value == null ? "" : value);
                SharedPreferences legacyPrefs = tryGetPrefsReadOnly(context);
                if (legacyPrefs != null && legacyPrefs.contains(key)) {
                    legacyPrefs.edit().remove(key).apply();
                }
                call.resolve();
            } catch (GeneralSecurityException | IOException | SecurityException e) {
                Log.e(TAG, "Encrypted draft write failed (existing files preserved)", e);
                call.reject("DRAFT_STORAGE_FAILED", e.getMessage());
            }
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
        if (!isValidKey(key)) {
            call.reject("KEY_REQUIRED");
            return;
        }
        Context context = getContext();
        if (isDraftKey(key)) {
            try {
                String fromFile = readEncryptedDraftFile(context, key);
                if (fromFile != null) {
                    JSObject result = new JSObject();
                    result.put("value", fromFile);
                    call.resolve(result);
                    return;
                }
                // One-shot migration of legacy drafts stored inside EncryptedSharedPreferences XML.
                SharedPreferences legacyPrefs = tryGetPrefsReadOnly(context);
                String legacyValue = legacyPrefs != null ? legacyPrefs.getString(key, null) : null;
                if (legacyValue != null) {
                    writeEncryptedDraftFile(context, key, legacyValue);
                    legacyPrefs.edit().remove(key).apply();
                }
                JSObject result = new JSObject();
                result.put("value", legacyValue);
                call.resolve(result);
            } catch (GeneralSecurityException | IOException | SecurityException e) {
                Log.e(TAG, "Encrypted draft read failed (draft file preserved, NOT deleted)", e);
                call.reject("DRAFT_DECRYPTION_FAILED", e.getMessage());
            }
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
        if (!isValidKey(key)) {
            call.reject("KEY_REQUIRED");
            return;
        }
        Context context = getContext();
        if (isDraftKey(key)) {
            try {
                File target = resolveDraftFile(context, key, ".bin");
                if (target.exists() && !target.delete()) {
                    call.reject("DRAFT_DELETE_FAILED", "Failed to delete draft file");
                    return;
                }
                SharedPreferences legacyPrefs = tryGetPrefsReadOnly(context);
                if (legacyPrefs != null && legacyPrefs.contains(key)) {
                    legacyPrefs.edit().remove(key).apply();
                }
                call.resolve();
            } catch (IOException | NoSuchAlgorithmException | SecurityException e) {
                Log.e(TAG, "Encrypted draft remove failed", e);
                call.reject("DRAFT_DELETE_FAILED", e.getMessage());
            }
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
