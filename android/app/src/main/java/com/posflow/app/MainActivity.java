package com.posflow.app;

import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.util.Locale;

import com.getcapacitor.BridgeActivity;
import com.posflow.app.printer.PosFlowPrinterPlugin;
import com.posflow.app.auth.PosFlowGoogleAuthPlugin;
import com.posflow.app.security.PosFlowKeystorePlugin;
import com.posflow.app.push.PosFlowPushPlugin;
import com.posflow.app.files.PosFlowMediaScanPlugin;
import com.posflow.app.files.BackupFolderPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    protected void attachBaseContext(Context newBase) {
        // Apply locale before the Activity is created so we do not trigger a
        // configuration-change recreate (which reloads the WebView).
        Locale locale = new Locale("en", "US");
        Locale.setDefault(locale);
        Configuration config = new Configuration(newBase.getResources().getConfiguration());
        config.setLocale(locale);
        super.attachBaseContext(newBase.createConfigurationContext(config));
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(com.posflow.app.lan.RestaurantLanPlugin.class);
        registerPlugin(PosFlowKeystorePlugin.class); // Keystore-wrapped local storage key
        registerPlugin(PosFlowPrinterPlugin.class);
        registerPlugin(PosFlowGoogleAuthPlugin.class); // Google sign-in (removable)
        registerPlugin(PosFlowPushPlugin.class); // FCM push token + tap routing
        registerPlugin(BackupFolderPlugin.class);
        registerPlugin(PosFlowMediaScanPlugin.class); // index saved backups so file managers show them
        super.onCreate(savedInstanceState);

        try {
            WebView webView = this.bridge.getWebView();
            if (webView != null) {
                WebSettings settings = webView.getSettings();
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setCacheMode(WebSettings.LOAD_DEFAULT);

                webView.addJavascriptInterface(new Object() {
                    @JavascriptInterface
                    public void print() {
                        runOnUiThread(() -> {
                            try {
                                PrintManager printManager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                                if (printManager != null) {
                                    PrintDocumentAdapter printAdapter = webView.createPrintDocumentAdapter("POSFlowApp_PrintJob");
                                    printManager.print("PosFlow Print", printAdapter, new PrintAttributes.Builder().build());
                                }
                            } catch (Exception e) {
                                e.printStackTrace();
                            }
                        });
                    }
                }, "AndroidPrinter");
            }
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}
