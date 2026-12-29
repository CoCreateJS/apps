module.exports = {
    organizationId: "",
    key: "",
    host: "",
    apps: {
        "appId": "app.cocreate.example",
        "name": "CoCreate Example",
        "version": "1.0.0",
        "description": "A demo of shared CoCreate Apps capabilities on Android, iOS, and Windows.",
        "publisherDisplayName": "CoCreate",
        "webDir": "./demo",
        "entry": "index.html",
        "capabilities": [
            "apps.android",
            "apps.ios",
            "apps.windows"
        ],
        "nativeAuthorization": [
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
        "allowedOrigins": [
            "https://appassets.androidplatform.net"
        ],
        "platforms": {
            "android": { "enabled": true },
            "windows": { "enabled": true },
            "ios": { "enabled": false }
        }
    },
    sources: [
        {
            array: "files",
            object: {
                name: "index.html",
                path: "/docs/apps",
                pathname: "/docs/apps/index.html",
                src: "{{./docs/index.html}}",
                host: ["CoCreateJS.com", "general.CoCreateJS.com"],
                directory: "apps",
                "content-type": "{{content-type}}",
                public: "true"
            }
        }
    ]
};
