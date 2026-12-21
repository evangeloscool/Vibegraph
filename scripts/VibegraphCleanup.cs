using System;
using System.IO;
using System.Threading;
using System.Windows.Forms;

// Embedded in the MSI. Runs as the user after a successful, explicitly requested removal.
static class Cleanup {
    static void CheckPath(string path) {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
            throw new IOException("Refusing to follow a link inside the app profile.");
    }
    static void DeleteProfile(DirectoryInfo dir) {
        CheckPath(dir.FullName);
        foreach (var item in dir.EnumerateFileSystemInfos()) {
            CheckPath(item.FullName);
            var child = item as DirectoryInfo;
            if (child != null) DeleteProfile(child);
            else item.Delete();
        }
        dir.Delete(false);
    }
    internal static void Clear(string local) {
        if (String.IsNullOrEmpty(local) || !Path.IsPathRooted(local)) throw new IOException("Local profile unavailable.");
        string root = Path.GetFullPath(Path.Combine(local, "com.vibegraph.app"));
        if (!Directory.Exists(root)) return;
        CheckPath(root);
        // Only these two app-owned entries. Never clear the install or documents directory.
        File.Delete(Path.Combine(root,"keys.bin"));
        var profile = new DirectoryInfo(Path.Combine(root,"EBWebView"));
        if (profile.Exists) DeleteProfile(profile);
    }
    [STAThread] static void Main(){
        string local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        for (int attempt=0; ; attempt++) {
            try { Clear(local); return; }
            catch(Exception e) {
                if (attempt<5 && e is IOException) { Thread.Sleep(400); continue; }
                MessageBox.Show("Vibegraph was uninstalled. Some local data could not be removed.\n"+
                    Path.Combine(local,"com.vibegraph.app")+"\n"+e.Message,"Vibegraph",MessageBoxButtons.OK,MessageBoxIcon.Warning);
                return;
            }
        }
    }
}
