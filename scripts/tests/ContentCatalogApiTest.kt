package com.ashmeet.hyperlauncher.utils.installer

import com.ashmeet.hyperbackend.modloaders.modpacks.api.ApiHandler
import com.ashmeet.hyperbackend.modloaders.modpacks.api.ModrinthService
import com.google.gson.JsonParser
import java.io.IOException
import kotlinx.coroutines.runBlocking

fun main() = runBlocking {
    var checks = 0
    suspend fun expectUnavailable(block: suspend () -> Any?) {
        try {
            block()
            error("A failed provider response must not look like an empty catalog")
        } catch (_: IOException) {
            checks++
        }
    }
    val searchResponse = """{"hits":[{"project_id":"project1","title":"Catalog entry","description":"A project","icon_url":null}]}"""
    val types = mapOf(ContentInstallerType.MODS to "mod", ContentInstallerType.DATAPACKS to "datapack", ContentInstallerType.RESOURCEPACKS to "resourcepack", ContentInstallerType.SHADERS to "shader")
    for ((type, facet) in types) {
        ApiHandler.response = searchResponse
        val projects = ModrinthService.search("", type)
        check(projects.single().title == "Catalog entry")
        check(ApiHandler.lastQuery["query"] == "")
        val facets = JsonParser.parseString(ApiHandler.lastQuery["facets"] as String).asJsonArray
        check(facets.size() == 1 && facets[0].asJsonArray[0].asString == "project_type:$facet")
        checks += 3
    }
    for (type in types.keys) {
        ApiHandler.response = searchResponse
        ModrinthService.search("", type, cleanMcVersion("fabric-loader-0.19.2-26.1.1"), "fabric")
        val facets = JsonParser.parseString(ApiHandler.lastQuery["facets"] as String).asJsonArray
            .map { it.asJsonArray[0].asString }
        check("versions:26.1.1" in facets && "versions:1.1" !in facets)
        check(("categories:fabric" in facets) == (type == ContentInstallerType.MODS))
        checks += 2
    }
    ApiHandler.response = null
    expectUnavailable { ModrinthService.search("", ContentInstallerType.MODS) }
    expectUnavailable { ModrinthService.getProjectVersions("project1") }
    expectUnavailable { ModrinthService.getProjectDetails("project1") }
    expectUnavailable { ModrinthService.getProjects(listOf("project1")) }
    ApiHandler.response = "{}"
    expectUnavailable { ModrinthService.search("", ContentInstallerType.SHADERS) }
    ApiHandler.response = """[{"id":"release1","name":"26.1.1 release","game_versions":["26.1.1"],"loaders":["fabric"],"version_type":"release","files":[{"primary":true,"url":"https://cdn.modrinth.com/data/project1/versions/release1/mod.jar"}],"dependencies":[{"project_id":"required1","version_id":"requiredVersion1","file_name":null,"dependency_type":"required"}]}]"""
    val version = ModrinthService.getProjectVersions("project1").single()
    check(version.gameVersions == listOf("26.1.1"))
    check(version.dependencies.single().versionId == "requiredVersion1")
    check(ModrinthService.getProjectVersions("project1", true).isEmpty())
    val hash = "a".repeat(128)
    ApiHandler.response = """[{"id":"dp","name":"Pack","game_versions":["1.21.1"],"loaders":["datapack"],"version_type":"release","files":[{"primary":true,"filename":"mod.jar","url":"mod.jar"},{"primary":false,"filename":"pack.zip","url":"pack.zip","hashes":{"sha512":"$hash"}}]}]"""
    val pack = ModrinthService.getProjectVersions("project1", true).single()
    check(pack.filename == "pack.zip" && pack.sha512 == hash && pack.downloadUrl == "pack.zip")
    check(pack.textures == null)
    val data = "godcaster-datapack-1.21.11-26.4-1.0.0-beta.7.zip"
    val textures = data.replace("datapack", "resourcepack")
    fun file(name: String, primary: Boolean) =
        """{"primary":$primary,"filename":"$name","url":"https://cdn.modrinth.com/data/test/$name","hashes":{"sha512":"$hash"}}"""
    fun release(vararg files: String) =
        """[{"id":"dp","name":"Godcaster","game_versions":["26.1.1"],"loaders":["datapack"],"version_type":"beta","files":[${files.joinToString(",")}]}]"""
    ApiHandler.response = release(file(textures, true), file(data, false))
    val pair = ModrinthService.getProjectVersions("project1", true).single()
    check(pair.filename == data && pair.textures?.filename == textures && pair.textures?.sha512 == hash)
    ApiHandler.response = release(file(data, true), file("lite-texturepack.zip", false), file("hd-texturepack.zip", false))
    check(ModrinthService.getProjectVersions("project1", true).single().textures == null)
    ApiHandler.response = release(file(textures, true))
    check(ModrinthService.getProjectVersions("project1", true).isEmpty())
    checks += 8
    println("Modrinth catalog API checks passed: $checks checks; blank discovery, category filters, exact versions, required references and explicit failures.")
}
