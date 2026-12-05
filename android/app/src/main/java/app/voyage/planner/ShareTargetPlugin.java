package app.voyage.planner;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * « Partager » → Voyage : lit l'intent ACTION_SEND (texte d'un e-mail, PDF ou capture d'écran) et le transmet
 * à la page (événement « shareReceived », conservé jusqu'à ce que la page l'écoute). Rien n'est écrit sur le disque.
 * Limites : 6 Mo pour un fichier, 60 000 caractères de texte.
 */
@CapacitorPlugin(name = "ShareTarget")
public class ShareTargetPlugin extends Plugin {
    private static final int MAX_BYTES = 6 * 1024 * 1024;
    private static final int MAX_TEXT = 60000;

    @Override
    public void load() {
        Intent intent = getActivity().getIntent();
        JSObject data = read(intent);
        if (data != null) {
            notifyListeners("shareReceived", data, true);
            // l'intent est consommé : une rotation ou un retour dans l'app ne relance pas l'import
            getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        JSObject data = read(intent);
        if (data != null) notifyListeners("shareReceived", data, true);
    }

    private JSObject read(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        JSObject out = new JSObject();
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text != null) out.put("text", cut(text.toString()));
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject != null) out.put("subject", cut(subject));
        String html = intent.getStringExtra(Intent.EXTRA_HTML_TEXT);
        if (html != null && html.length() <= 600000) out.put("html", html);
        Uri uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri != null) {
            String type = getContext().getContentResolver().getType(uri);
            if (type == null) type = intent.getType();
            try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
                if (in != null) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] chunk = new byte[64 * 1024];
                    int n;
                    boolean tooBig = false;
                    while ((n = in.read(chunk)) != -1) {
                        if (buf.size() + n > MAX_BYTES) { tooBig = true; break; }
                        buf.write(chunk, 0, n);
                    }
                    if (tooBig) out.put("error", "tooBig");
                    else {
                        JSObject file = new JSObject();
                        file.put("name", displayName(uri));
                        file.put("type", type == null ? "" : type);
                        file.put("data", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP));
                        out.put("file", file);
                    }
                }
            } catch (Exception e) {
                out.put("error", "unreadable");
            }
        }
        return out.length() > 0 ? out : null;
    }

    private String cut(String s) {
        return s.length() > MAX_TEXT ? s.substring(0, MAX_TEXT) : s;
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null) return name.length() > 80 ? name.substring(0, 80) : name;
            }
        } catch (Exception ignored) {
            // nom inconnu
        }
        return "document";
    }
}
