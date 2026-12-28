fn main() {
    println!("cargo:rerun-if-changed=web/assets/app_icon.ico");
    #[cfg(target_os = "windows")]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("web/assets/app_icon.ico");
        res.set("ProductName", "Terraria Companion");
        res.set("FileDescription", "Terraria Companion — Помощник по Terraria 1.4.5+");
        if let Err(e) = res.compile() {
            println!("cargo:warning=winresource failed: {}", e);
        }
    }
}
