"""Build the per-user Windows beta MSI with 64-bit Python 3.12 after npm run tauri build -- --no-bundle."""
from pathlib import Path
import msilib as m
from msilib import schema,sequence
import sys
assert m.AMD64
out=Path(sys.argv[1])
assert not out.exists()
db=m.init_database(str(out),schema,"Vibegraph","{AEAC251A-ED8A-448B-8879-93EC2BF44879}","0.1.0","Vibegraph")
def add(table,*rows):
    m.add_data(db,table,list(rows))
si=db.GetSummaryInformation(3)
si.SetProperty(m.PID_WORDCOUNT,10)
si.SetProperty(m.PID_PAGECOUNT,500)
si.Persist()
add('Property',('UpgradeCode','{DD30EB16-F641-435C-8E1B-056937F5DA00}'),('INSTALLLEVEL','1'),('ARPNOMODIFY','1'),('ARPSYSTEMCOMPONENT','1'))
# Upgrade the original 0.1.0 MSI, including an equal-version install, within the rollback transaction.
add('Upgrade',('{DD30EB16-F641-435C-8E1B-056937F5DA00}',None,'0.1.0',None,512,None,'OLDVIBEGRAPH'))
add('Property',('SecureCustomProperties','OLDVIBEGRAPH;DESKTOPSHORTCUT;STARTSHORTCUT;INSTALLDIR;VIBEGRAPHCLEAN'),('ARPPRODUCTICON','Vibegraph.ico'))
# Remember the chosen directory when Windows runs a repair or uninstall.
add('RegLocator',('VibegraphLocation',1,r'Software\Vibegraph\Setup','InstallDir',18))
add('AppSearch',('INSTALLDIR','VibegraphLocation'))
add('Registry',('InstallLocation',1,r'Software\Vibegraph\Setup','InstallDir','[INSTALLDIR]','Main'))
# Windows Settings should launch our per-user confirmation dialog instead of a second generic MSI entry.
arp=r'Software\Microsoft\Windows\CurrentVersion\Uninstall\Vibegraph'
for name,value in [('DisplayName','Vibegraph'),('DisplayVersion','0.1.0 Beta'),('Publisher','Vibegraph'),
                   ('DisplayIcon','"[INSTALLDIR]vibegraph.exe",0'),('InstallLocation','[INSTALLDIR]'),
                   ('UninstallString','"[INSTALLDIR]Uninstall.exe"'),('NoModify','#1'),('NoRepair','#1')]:
    add('Registry',('App'+name,1,arp,name,value,'Main'))
# Immediate, impersonated action after commit. A failed, cancelled or upgrading MSI must never erase data.
add('Binary',('ProfileCleanup',m.Binary(sys.argv[3])))
add('CustomAction',('ClearVibegraphProfile',2+64,'ProfileCleanup',None))
add('InstallExecuteSequence',('ClearVibegraphProfile',
    'Installed AND REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE AND VIBEGRAPHCLEAN="1"',6700))
add('Icon',('Vibegraph.ico',m.Binary('src-tauri/icons/icon.ico')))
add('InstallUISequence',*[row for row in sequence.InstallUISequence if row[2]>0])
add('InstallExecuteSequence',*[(name,cond,1510 if name=='RemoveExistingProducts' else pos) for name,cond,pos in sequence.InstallExecuteSequence])
add('AdminExecuteSequence',*sequence.AdminExecuteSequence)
add('AdminUISequence',*[row for row in sequence.AdminUISequence if row[2]>0])
cab=m.CAB('Vibegraph.cab')
feature=m.Feature(db,'Editor','Vibegraph','Desktop photo editor',1)
root=m.Directory(db,cab,None,str(Path.cwd()),'TARGETDIR','SourceDir')
appdata=m.Directory(db,cab,root,'.','LocalAppDataFolder','.')
menu=m.Directory(db,cab,root,'.','ProgramMenuFolder','.')
programs=m.Directory(db,cab,appdata,'.','UserPrograms','Programs')
desktop=m.Directory(db,cab,root,'.','DesktopFolder','.')
dest=m.Directory(db,cab,programs,'.','INSTALLDIR','VIBEGR~1|Vibegraph')
dest.start_component('Main',feature,0,'vibegraph.exe')
dest.add_file('vibegraph.exe','src-tauri/target/release/vibegraph.exe','0.1.0.0')
dest.add_file('Uninstall.exe',sys.argv[2],'0.1.0.0')
dest.add_file('THIRD_PARTY_NOTICES.txt','THIRD_PARTY_NOTICES.txt')
dest.add_file('LICENSE.txt','LICENSE')
dest.add_file('Privacy.txt','PRIVACY.md')
dest.add_file('BRANDING.txt','BRANDING.md')
add('Component',('StartLink','{7B91553F-1220-46B9-A6F6-FB86D7E379DF}','ProgramMenuFolder',324,'STARTSHORTCUT = "1"','StartMarker'))
add('Registry',('StartMarker',1,r'Software\Vibegraph\Setup','StartShortcut','#1','StartLink'))
add('FeatureComponents',('Editor','StartLink'))
add('Shortcut',('Vibegraph','ProgramMenuFolder','VIBEGR~1|Vibegraph','StartLink','[#vibegraph.exe]',None,'Vibegraph photo editor',None,None,None,1,'INSTALLDIR'))
# The optional desktop shortcut has its own per-user registry key path.
add('Component',('DesktopLink','{6555F438-0EA3-4835-8327-3B948D667613}','DesktopFolder',324,'DESKTOPSHORTCUT = "1"','DesktopMarker'))
add('Registry',('DesktopMarker',1,r'Software\Vibegraph\Setup','DesktopShortcut','#1','DesktopLink'))
add('FeatureComponents',('Editor','DesktopLink'))
add('Shortcut',('VibegraphDesktop','DesktopFolder','VIBEGR~1|Vibegraph','DesktopLink','[#vibegraph.exe]',None,'Vibegraph photo editor',None,None,None,1,'INSTALLDIR'))
add('RemoveFile',('RemoveBetaDirectory','Main',None,'INSTALLDIR',2))
cab.commit(db)
db.Commit()
db.Close()
