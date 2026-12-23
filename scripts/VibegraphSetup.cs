using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using Microsoft.Win32;

[assembly: AssemblyTitle("Vibegraph Setup")]
[assembly: AssemblyProduct("Vibegraph")]
[assembly: AssemblyFileVersion("0.2.0.0")]
[assembly: AssemblyVersion("0.2.0.0")]

class Setup : Form {
    const string Code="{536DD4C2-A7B9-4D5A-B0E0-C133A2A1717B}";
    const string FirstBeta="{AEAC251A-ED8A-448B-8879-93EC2BF44879}";
    const string OutlineBeta="{A4FBEF69-18CF-41EF-927E-4B721C6B8CA6}";
    const string LayerBeta="{B3E32F81-DE47-4027-8F5E-BDA370952128}";
    const string PrivacyBeta="{9C4B4CBF-8544-45A8-9304-EF837C3413CD}";
    const string CopyBeta="{F2031C64-13C4-4B98-868E-D326ADCA2141}";
    const string PriorBeta="{62A97550-16D8-4833-B48A-84E78214839F}";
    const string BrandWizard="{90AB2479-927A-4C35-9AAA-F43F4C5B2C23}";
    const string EarlierWizard="{811B63C8-B471-4B78-83FE-B03773E642EC}";
    const string Prior="{813FAE5D-02BA-4763-B3B5-09838B980673}";
    const string Original="{56490478-F6AD-4204-98ED-2AA29B17509B}";
    const string Key=@"HKEY_CURRENT_USER\Software\Vibegraph\Setup";
    static readonly string DefaultFolder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Vibegraph");
    [DllImport("msi.dll", CharSet=CharSet.Unicode)] static extern int MsiQueryProductState(string product);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd,int msg,IntPtr wp,IntPtr lp);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static bool Installed(string id){return MsiQueryProductState(id)==5;}
    readonly bool repair=Installed(Code), previous=Installed(Prior)||Installed(EarlierWizard)||Installed(BrandWizard)||Installed(PriorBeta)||Installed(CopyBeta)||Installed(PrivacyBeta)||Installed(LayerBeta)||Installed(OutlineBeta)||Installed(FirstBeta), legacy=Installed(Original);
    static Color C(string value){return ColorTranslator.FromHtml("#"+value);}
    readonly Color line=C("303035"), ink=C("eeeef1"), muted=C("b2b2bd"), blue=C("2680eb"), dark=C("101012");
    readonly bool keepLocation=Installed(Code)||Installed(EarlierWizard)||Installed(BrandWizard)||Installed(PriorBeta)||Installed(CopyBeta)||Installed(PrivacyBeta)||Installed(LayerBeta)||Installed(OutlineBeta)||Installed(FirstBeta);
    readonly Button[] tabs=new Button[3];
    Panel body, marker, header, status;
    TextBox path;
    TextBox doc;
    Label headline,detail;
    CheckBox start,desktop,launch;
    Button next,cancel,exit;
    ProgressBar progress;
    bool running,done;
    string folder;
    T Add<T>(Control parent,T c,int x,int y,int w,int h) where T:Control{
        c.Bounds=new Rectangle(x,y,w,h);parent.Controls.Add(c);return c;
    }
    Label TextAt(Control parent,string text,int x,int y,int w,int h,Color color,int px=12,bool bold=false){
        return Add(parent,new Label{Text=text,ForeColor=color,TextAlign=ContentAlignment.MiddleLeft,UseMnemonic=false,
            Font=new Font(bold?"Segoe UI Semibold":"Segoe UI",px,FontStyle.Regular,GraphicsUnit.Pixel)},x,y,w,h);
    }
    Button Btn(Control parent,string caption,int x,int y,int w,int h,Color bg){
        var b=Add(parent,new Button{Text=caption,FlatStyle=FlatStyle.Flat,BackColor=bg,Cursor=Cursors.Hand,
            Font=new Font("Segoe UI Semibold",12,GraphicsUnit.Pixel)},x,y,w,h);
        b.FlatAppearance.BorderSize=0;
        b.FlatAppearance.MouseOverBackColor=bg==blue?C("398df0"):C("35353c");
        b.FlatAppearance.MouseDownBackColor=bg==blue?C("1865bb"):C("202025");return b;
    }
    CheckBox Check(Control p,string caption,int x,int y,int width,bool value){
        var box=Add(p,new CheckBox{Text="  "+caption,Checked=value,FlatStyle=FlatStyle.Flat,Cursor=Cursors.Hand,
            UseVisualStyleBackColor=false},x,y,width,25);
        EventHandler tint=delegate{box.ForeColor=box.Checked?C("a6cfff"):ink;};
        box.CheckedChanged+=tint;tint(null,null);return box;
    }
    void Drag(object sender,MouseEventArgs e){
        if(e.Button==MouseButtons.Left){ReleaseCapture();SendMessage(Handle,0xA1,(IntPtr)2,IntPtr.Zero);}
    }
    static Stream Resource(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
    static string Read(string name){using(var r=new StreamReader(Resource(name)))return r.ReadToEnd();}
    void Page(int index){
        if(running||done)return;
        for(int i=0;i<tabs.Length;i++)tabs[i].ForeColor=i==index?C("91c5ff"):muted;
        marker.Left=tabs[index].Left;marker.Width=tabs[index].Width;
        body.Visible=index==0;doc.Visible=index!=0;
        cancel.Visible=index==0;
        next.Text=index==0?(repair?"Repair":previous||legacy?"Update":"Install"):"Back";
        if(index!=0){
            string text=index==1?Read("privacy").Replace("**","").Replace("## ","").Replace("# ","").Replace(((char)96).ToString(),""):
                "VIBEGRAPH SOURCE CODE\n\nThe name and logo have separate terms below.\n\n"+Read("license")+"\n\n"+Read("branding")+"\n\n"+Read("thirdparty");
            doc.Text=text.Replace("\r\n","\n").Replace("\n","\r\n");
            doc.SelectionStart=0;doc.SelectionLength=0;doc.ScrollToCaret();
            CancelButton=next;
        }else{
            CancelButton=cancel;
        }
    }
    public Setup(){
        Text="Vibegraph Setup";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font=new Font("Segoe UI",12,GraphicsUnit.Pixel);ForeColor=ink;BackColor=C("19191d");
        FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.CenterScreen;
        AutoScaleDimensions=new SizeF(96,96);AutoScaleMode=AutoScaleMode.Dpi;ClientSize=new Size(552,435);
        DoubleBuffered=true;
        Paint+=delegate(object s,PaintEventArgs e){using(var pen=new Pen(C("43434a")))e.Graphics.DrawRectangle(pen,0,0,ClientSize.Width-1,ClientSize.Height-1);};
        header=Add(this,new Panel{BackColor=C("202024")},1,1,550,43);
        var logo=Add(header,new PictureBox{SizeMode=PictureBoxSizeMode.Zoom},16,9,25,25);
        using(var stream=Resource("logo.png"))using(var img=Image.FromStream(stream))logo.Image=new Bitmap(img);
        var name=TextAt(header,"Vibegraph Setup",50,0,140,43,ink,13,true);
        var ver=TextAt(header,"v0.2.0 Beta",193,0,250,43,muted,11);
        foreach(Control c in new Control[]{header,logo,name,ver})c.MouseDown+=Drag;
        exit=Btn(header,"\u00d7",510,5,34,32,header.BackColor);exit.Font=new Font("Segoe UI",18,GraphicsUnit.Pixel);
        exit.AccessibleName="Close";exit.FlatAppearance.MouseOverBackColor=C("bd3838");exit.Click+=delegate{Close();};
        var titles=new[]{"Setup","Privacy","Licenses"};
        for(int i=0;i<3;i++){int j=i;tabs[i]=Btn(this,titles[i],16+i*83,49,82,30,BackColor);tabs[i].Click+=delegate{Page(j);};}
        foreach(int y in new[]{81,376})Add(this,new Panel{BackColor=line},1,y,550,1);
        marker=Add(this,new Panel{BackColor=blue},16,79,82,2);marker.BringToFront();
        body=Add(this,new Panel(),1,82,550,294);
        TextAt(body,"INSTALL LOCATION",19,11,220,22,ink,11,true);
        var frame=Add(body,new Panel{BackColor=line},19,40,418,32);
        var fill=Add(frame,new Panel{BackColor=dark},1,1,416,30);
        path=Add(fill,new TextBox{BorderStyle=BorderStyle.None,BackColor=dark,ForeColor=ink,AccessibleName="Install location"},9,7,398,21);
        path.GotFocus+=delegate{frame.BackColor=blue;};path.LostFocus+=delegate{frame.BackColor=line;};
        path.Text=keepLocation?(string)Registry.GetValue(Key,"InstallDir",DefaultFolder)??DefaultFolder:DefaultFolder;
        path.ReadOnly=keepLocation;
        var browse=Btn(body,"Browse...",445,40,86,32,C("303036"));browse.Enabled=!keepLocation;
        browse.Click+=delegate{
            using(var picker=new FolderBrowserDialog{Description="Choose a folder for Vibegraph",ShowNewFolderButton=true,RootFolder=Environment.SpecialFolder.Desktop}){
                if(Directory.Exists(path.Text))picker.SelectedPath=path.Text;
                if(picker.ShowDialog(this)!=DialogResult.OK)return;
                string dir=picker.SelectedPath;
                path.Text=String.Equals(Path.GetFileName(dir),"Vibegraph",StringComparison.OrdinalIgnoreCase)?dir:Path.Combine(dir,"Vibegraph");
                path.SelectionStart=path.TextLength;path.ScrollToCaret();
            }
        };
        TextAt(body,keepLocation?"To change folders, uninstall Vibegraph first.":legacy?"Replaces Vibegraph Beta for this account.":previous?"Updates Vibegraph for this account.":"Only for your Windows account",19,75,505,21,muted,11);
        Add(body,new Panel{BackColor=line},0,108,550,1);
        TextAt(body,"SHORTCUTS",19,119,200,20,ink,11,true);
        start=Check(body,"Start menu",20,145,148,!keepLocation||Registry.GetValue(Key,"StartShortcut",null)!=null);
        desktop=Check(body,"Desktop",184,145,150,(repair||previous)&&File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"Vibegraph.lnk")));
        Add(body,new Panel{BackColor=line},0,184,550,1);
        TextAt(body,"PRIVACY",19,195,180,20,ink,11,true);
        var more=Btn(body,"Read privacy notice",388,190,144,28,BackColor);more.ForeColor=C("91c5ff");more.Click+=delegate{Page(1);};
        TextAt(body,"No ads or tracking. Vibegraph sends no photos, prompts or keys to its developers.\nWith AI on, opening a photo or making a selection can send the image and edit details to your AI provider. Model downloads also contact third-party services.",19,218,512,66,muted);
        doc=Add(this,new TextBox{Multiline=true,ReadOnly=true,BackColor=BackColor,BorderStyle=BorderStyle.None,ForeColor=ink,
            Visible=false,ScrollBars=ScrollBars.Vertical,MaxLength=10000000},20,101,512,258);
        status=Add(this,new Panel{Visible=false},1,82,550,294);
        headline=TextAt(status,"",20,57,510,37,ink,18,true);detail=TextAt(status,"",20,99,510,52,muted);
        launch=Check(status,"Launch Vibegraph",20,169,300,true);launch.Visible=false;
        progress=Add(status,new ProgressBar{Style=ProgressBarStyle.Marquee},20,170,508,6);
        cancel=Btn(this,"Cancel",329,389,94,32,C("303036"));next=Btn(this,"Install",431,389,101,32,blue);
        AcceptButton=next;CancelButton=cancel;
        cancel.Click+=delegate{if(doc.Visible)Page(0);else Close();};next.Click+=Continue;
        FormClosing+=delegate(object sender,FormClosingEventArgs e){if(running&&e.CloseReason==CloseReason.UserClosing)e.Cancel=true;};
        Page(0);
    }
    static bool EditorOpen(){
        foreach(var p in Process.GetProcessesByName("vibegraph")){
            using(p){try{if(p.SessionId==Process.GetCurrentProcess().SessionId)return true;}catch(InvalidOperationException){}}
        }
        return false;
    }
    static string ValidatePath(string input,bool managed){
        string dir=Environment.ExpandEnvironmentVariables(input.Trim());
        if(!System.Text.RegularExpressions.Regex.IsMatch(dir,@"^[a-zA-Z]:\\")||dir.IndexOfAny(Path.GetInvalidPathChars())>=0)
            throw new IOException("Choose a local folder using a full drive path.");
        dir=Path.GetFullPath(dir).TrimEnd('\\');
        if(dir.Length<4||dir.Length>210||dir.EndsWith(".")||dir.EndsWith(" ")||File.Exists(dir))
            throw new IOException("Choose a valid application folder, not a file or drive root.");
        if(!managed&&Directory.Exists(dir)&&Directory.GetFileSystemEntries(dir).Length!=0)
            throw new IOException("Choose an empty folder to keep your existing files safe.");
        return dir;
    }
    static string Options(string msi,string log,string folder,bool start,bool desktop,bool repair){
        return "/i \""+msi+"\" /qn /norestart REBOOT=ReallySuppress INSTALLDIR=\""+folder+"\" STARTSHORTCUT="+(start?"1":"0")+
            " DESKTOPSHORTCUT="+(desktop?"1":"0")+(repair?" REINSTALL=ALL REINSTALLMODE=vomus":"")+" /L*v \""+log+"\"";
    }
    void Busy(bool busy){
        running=busy;exit.Enabled=next.Enabled=cancel.Enabled=!busy;
        foreach(var t in tabs)t.Enabled=!busy&&!done;
        body.Visible=!busy&&!done;status.Visible=busy||done;
        progress.Visible=busy;launch.Visible=done;cancel.Visible=!done;
    }
    async void Continue(object sender,EventArgs args){
        if(running)return;
        if(doc.Visible){Page(0);return;}
        if(done){
            if(launch.Checked)try{
                // Launch the editor independently. Never wait for the user's editing session.
                using(var editor=Process.Start(new ProcessStartInfo(Path.Combine(folder,"vibegraph.exe")){
                    WorkingDirectory=folder,UseShellExecute=false
                })){
                    if(editor==null)throw new IOException("Windows could not start Vibegraph.");
                }
            }
            catch(Exception e){MessageBox.Show(this,e.Message,"Could not open Vibegraph");return;}
            Close();return;
        }
        if(EditorOpen()){MessageBox.Show(this,"Save your work and close Vibegraph, then try again.",Text);return;}
        try{
            folder=ValidatePath(path.Text,keepLocation||(previous&&string.Equals(path.Text.TrimEnd('\\'),DefaultFolder,StringComparison.OrdinalIgnoreCase)));
        }catch(Exception e){MessageBox.Show(this,e.Message,Text);path.Focus();return;}
        Busy(true);headline.Text="Installing Vibegraph";detail.Text="Preparing application files...";
        var temp=Path.Combine(Path.GetTempPath(),"Vibegraph-"+Guid.NewGuid().ToString("N"));
        var msi=Path.Combine(temp,"Vibegraph.msi");
        var log=Path.Combine(Path.GetTempPath(),"Vibegraph-"+Guid.NewGuid().ToString("N")+".log");
        try{
            Directory.CreateDirectory(temp);
            using(var src=Resource("app.msi"))
            using(var dest=File.Open(msi,FileMode.CreateNew,FileAccess.Write,FileShare.None))await src.CopyToAsync(dest);
            detail.Text="Windows Installer is setting up Vibegraph in\n"+folder;
            // Windows refuses to "repair" with a newer build of the same version (1603, SecureRepair), so an
            // installed copy is removed first. Without VIBEGRAPHCLEAN its settings, keys and caches stay.
            if(repair){
                detail.Text="Replacing the installed Vibegraph...";
                int removed=await Task.Run(delegate{
                    using(var p=Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),
                        "/x "+Code+" /qn /norestart REBOOT=ReallySuppress"){UseShellExecute=false})){
                        p.WaitForExit();return p.ExitCode;
                    }
                });
                if(removed!=0&&removed!=3010&&removed!=1605)throw new Exception("Could not replace the installed Vibegraph (Windows Installer returned "+removed+").");
                detail.Text="Windows Installer is setting up Vibegraph in\n"+folder;
            }
            string options=Options(msi,log,folder,start.Checked,desktop.Checked,false);
            int result=await Task.Run(delegate{
                using(var p=Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,"msiexec.exe"),options){UseShellExecute=false})){
                    p.WaitForExit();return p.ExitCode;
                }
            });
            if(result!=0&&result!=3010)throw new Exception("Windows Installer returned "+result+".\nLog: "+log);
            if(!File.Exists(Path.Combine(folder,"vibegraph.exe")))throw new Exception("Application file missing. Log: "+log);
            done=true;headline.Text="Vibegraph is installed";
            detail.Text=result==3010?"Restart Windows before opening Vibegraph.":folder;
            launch.Checked=launch.Enabled=result==0;CancelButton=null;next.Text="Finish";
            try{File.Delete(log);}catch(IOException){}catch(UnauthorizedAccessException){}
        }catch(Exception e){
            MessageBox.Show(this,e.Message,"Installation incomplete",MessageBoxButtons.OK,MessageBoxIcon.Error);next.Text="Retry";
        }finally{
            Busy(false);
            try{File.Delete(msi);Directory.Delete(temp);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
    [STAThread] static void Main(){
        SetProcessDPIAware();Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Setup());
    }
}
