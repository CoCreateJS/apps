module.exports = {
    organizationId: "",
    key: "",
    host: "",
    apps: {
        "appId": "app.cocreate.example",
        "name": "CoCreate Example",
        "version": "1.0.0",
        "webDir": "./your-app/dist",
        "entry": "index.html",
        "capabilities": [
            "device.contacts.select",
            "device.contacts.getProperties"
        ],
        "allowedOrigins": [
            "https://appassets.androidplatform.net"
        ],
        "platforms": {
            "android": { "enabled": true },
            "ios": { "enabled": false },
            "windows": { "enabled": false }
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
