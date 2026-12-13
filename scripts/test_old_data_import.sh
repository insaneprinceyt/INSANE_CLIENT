#!/usr/bin/env bash
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
settings="$root/Hyper_Launcher_v3/src/main/java/com/ashmeet/hyperlauncher/fragments/settings/LauncherPreferenceMiscellaneousFragment.kt"
grep -q 'rememberOldDataImport(destination)' "$settings"
if grep -q 'DataMigrator(' "$settings"; then exit 1; fi
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
cd "$work"
: "${JAVA_HOME:?Set JAVA_HOME to JDK 21}"
L=${GRADLE_HOME:?Set GRADLE_HOME to Gradle 9.6}/lib
CP=$(echo $L/{kotlin-stdlib*,*coroutines*}.jar|tr ' ' :)
sed '/^@Composable/,$d;/^package/d;/^import android/d' "$root"/Hyper_Launcher_v3/src/main/java/com/ashmeet/hyperlauncher/screens/instances/OldDataImport.kt >Test.kt
cat >>Test.kt <<'KT'
data class Uri(val file: File,val list:Boolean=false)
object Docs {
 const val EXTRA_LOADING="";const val EXTRA_ERROR=""
 fun getTreeDocumentId(tree:Uri)=tree.file.path
 fun buildDocumentUriUsingTree(tree:Uri,id:String)=Uri(File(id))
 fun buildChildDocumentsUriUsingTree(tree:Uri,id:String)=Uri(File(id),true)
}
object Doc {
 const val COLUMN_DOCUMENT_ID=""; const val COLUMN_DISPLAY_NAME=""; const val COLUMN_MIME_TYPE=""; const val COLUMN_SIZE=""; const val MIME_TYPE_DIR="dir"
}
class ContentResolver {
 fun query(u:Uri,c:Array<String>,a:Any?,b:Any?,d:Any?)=Rows(if(u.list)u.file.listFiles()!! else arrayOf(u.file))
 fun openInputStream(u:Uri)=u.file.inputStream()
}
class Rows(val files:Array<File>):java.io.Closeable {
 var i=-1
 val extras get()=this
 fun moveToNext()=++i<files.size
 fun getString(n:Int)=files[i].let{when(n){0->it.path;1->it.name;else->if(it.isDirectory)"dir" else "file"}}
 fun getLong(n:Int)=files[i].length()+if(files[i].name=="broken.jar")1 else 0
 fun getString(key:String):String?=null
 fun getBoolean(s:String)=false
 fun isNull(n:Int)=false
 override fun close(){}
}
fun main()=runBlocking {
 val tmp=Files.createTempDirectory("phone").toFile()
 try {
 val green=File(tmp,"green/shared_dir");val red=File(tmp,"red");val priv=File(tmp,"private")
 val names=listOf("saves/W/level.dat","saves/W/region/a","mods/a.jar","options.txt","resourcepacks/a.zip","shaderpacks/b.zip","skins/a.png","capes/a.png")
 for(n in names+"accounts.json"){val f=File(green,n);f.parentFile.mkdirs();f.writeText(n)}
 fun importer(dir:File)=OldDataImport(ContentResolver(),Uri(dir),red,priv)
 println(importer(green).run())
 for(n in names)check(File(if(n.startsWith("skins")||n.startsWith("capes"))priv else red,n).readText()==n)
 check(!File(red,"accounts.json").exists())
 File(red,"saves/W/level.dat").writeText("new")
 println(importer(green).run())
 check(File(red,"saves/W/level.dat").readText()=="new")
 check(File(green,"saves/W/level.dat").readText()=="saves/W/level.dat")
 File(green,"mods/broken.jar").writeText("test")
 check(runCatching{importer(File(green,"mods")).run()}.isFailure)
 check(File(red,"mods").list()!!.size==1)
 println("PASS")
 } finally {tmp.deleteRecursively()}
}
KT
"$JAVA_HOME/bin/java" -cp "$L/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-reflect -no-stdlib -classpath "$CP" Test.kt -d test.jar && "$JAVA_HOME/bin/java" -cp "$CP:test.jar" TestKt
