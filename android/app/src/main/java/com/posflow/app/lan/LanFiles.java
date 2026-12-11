package com.posflow.app.lan;
import android.content.Context;
import android.util.AtomicFile;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
/** Private fsync+atomic storage. Acknowledged events survive process restart. */
final class LanFiles {
 static synchronized JSONObject read(Context c,String owner,String kind)throws Exception{
  AtomicFile f=file(c,owner,kind);if(!f.getBaseFile().exists())return new JSONObject();
  try(FileInputStream in=f.openRead()){ByteArrayOutputStream bytes=new ByteArrayOutputStream();byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1)bytes.write(buf,0,n);return new JSONObject(bytes.toString("UTF-8"));}
 }
 static synchronized void write(Context c,String owner,String kind,JSONObject value)throws Exception{
  AtomicFile f=file(c,owner,kind);FileOutputStream out=null;
  try{out=f.startWrite();out.write(value.toString().getBytes(StandardCharsets.UTF_8));f.finishWrite(out);}
  catch(Exception e){if(out!=null)f.failWrite(out);throw e;}
 }
 private static AtomicFile file(Context c,String owner,String kind){
  if(!owner.matches("[a-fA-F0-9-]{36}")||!kind.matches("hub|client|mail|peers"))throw new IllegalArgumentException("Invalid LAN scope");
  return new AtomicFile(new File(c.getNoBackupFilesDir(),"lan-"+owner+"-"+kind+".json"));
 }
}
