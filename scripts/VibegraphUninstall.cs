using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Uninstall Vibegraph")]
[assembly: System.Reflection.AssemblyProduct("Vibegraph")]
[assembly: System.Reflection.AssemblyFileVersion("0.2.0.0")]

sealed class Uninstall : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern int MsiQueryProductState(string product);
    const string Code="{536DD4C2-A7B9-4D5A-B0E0-C133A2A1717B}";
    readonly CheckBox clean = new CheckBox {
        Text="  Also delete settings, saved API keys and caches", Checked=true,
        FlatStyle=FlatStyle.Flat, ForeColor=Color.FromArgb(166,207,255),
        Bounds=new Rectangle(20,66,472,28), Cursor=Cursors.Hand
    };
    public Uninstall(){
        Text="Uninstall Vibegraph";
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Segoe UI", 13, GraphicsUnit.Pixel);
        ForeColor=Color.WhiteSmoke; BackColor=Color.FromArgb(25,25,29);
        AutoScaleDimensions=new SizeF(96,96); AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize=new Size(508,220); FormBorderStyle=FormBorderStyle.FixedDialog;
        MaximizeBox=MinimizeBox=false; StartPosition=FormStartPosition.CenterScreen;
        Controls.Add(new Label {Text="Uninstall Vibegraph?", Font=new Font("Segoe UI Semibold",18,GraphicsUnit.Pixel),
            Bounds=new Rectangle(20,18,462,34)});
        Controls.Add(clean);
        Controls.Add(new Label {Text="Includes presets, looks, actions, imported LUTs and patterns.\nYour project files and exports stay where you saved them.",
            ForeColor=Color.FromArgb(184,184,194),Bounds=new Rectangle(40,98,454,48)});
        var cancel=ButtonAt("Cancel",274,Color.FromArgb(48,48,54));
        cancel.DialogResult=DialogResult.Cancel; CancelButton=cancel;
        var remove=ButtonAt("Uninstall",382,Color.FromArgb(38,128,235));
        remove.Click+=Remove;
        ActiveControl=cancel;
    }
    Button ButtonAt(string label,int x,Color bg){
        var b=new Button{Text=label,Bounds=new Rectangle(x,166,102,34),FlatStyle=FlatStyle.Flat,BackColor=bg,Cursor=Cursors.Hand};
        b.FlatAppearance.BorderSize=0; Controls.Add(b); return b;
    }
    internal static string Options(bool erase){
        return "/x "+Code+" /passive /norestart"+(erase?" VIBEGRAPHCLEAN=1":"");
    }
    void Remove(object sender,EventArgs args){
        try {
            if(MsiQueryProductState(Code)!=5) throw new IOException("This Vibegraph version is no longer installed.");
            foreach(var p in Process.GetProcessesByName("vibegraph")){
                using(p) { if(p.SessionId==Process.GetCurrentProcess().SessionId)
                    throw new IOException("Save your work and close Vibegraph first."); }
            }
            // Let MSI own the progress window. Release this executable before RemoveFiles.
            using(var child=Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),Options(clean.Checked)){
                UseShellExecute=false, WorkingDirectory=Environment.SystemDirectory
            })){
                if(child==null) throw new IOException("Windows Installer did not start.");
            }
            Close();
        } catch(Exception e){MessageBox.Show(this,e.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
    }
    [STAThread] static void Main(){
        SetProcessDPIAware(); Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Uninstall());
    }
}
