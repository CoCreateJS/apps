module.exports = {
    apps: {
        appId: "app.cocreate.example",
        name: "CoCreate Example",
        version: "1.0.0",
        description: "A demo of shared CoCreate Apps capabilities on Android, iOS, and Windows.",
        publisherDisplayName: "CoCreate",
        webDir: "./",
        entry: "index.html",
        output: "./dist",
        capabilities: [
            "apps.android",
            "apps.ios",
            "apps.windows"
        ],
        nativeAuthorization: [
            "android.content.Intent",
            "android.content.Intent.setType",
            "com.cocreate.apps.MainActivity",
            "com.cocreate.apps.MainActivity.launchForResult",
            "com.cocreate.apps.MainActivity.selectedContactNames",
            "System.Math",
            "System.Math.Max",
            "CoCreate.Apps.MainWindow",
            "CoCreate.Apps.MainWindow.Title",
            "Microsoft.UI.Xaml.Window",
            "Microsoft.UI.Xaml.Window.Title",
            "NSString",
            "NSString.stringWithString:",
            "NSString.length"
        ],
        allowedOrigins: [
            "https://appassets.androidplatform.net"
        ]
    }
};
