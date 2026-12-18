module.exports = {
    organizationId: "",
    key: "",
    host: "",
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
