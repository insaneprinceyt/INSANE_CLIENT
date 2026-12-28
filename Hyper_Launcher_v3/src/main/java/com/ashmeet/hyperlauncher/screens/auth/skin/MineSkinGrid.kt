package com.ashmeet.hyperlauncher.screens.auth.skin

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
internal fun MineSkinGrid(onApply: (TextureItem) -> Unit) {
    var search by rememberSaveable { mutableStateOf("") }
    var entries by remember(search) { mutableStateOf(emptyList<TextureItem>()) }
    var after by remember(search) { mutableStateOf<String?>(null) }
    var request by remember(search) { mutableIntStateOf(0) }
    var loading by remember(search) { mutableStateOf(true) }
    var failure by remember(search) { mutableStateOf<String?>(null) }
    val cursors = remember(search) { mutableSetOf<String>() }
    val grid = rememberLazyGridState()
    LaunchedEffect(search,request) {
        loading = true
        failure = null
        try {
            if (request == 0) {
                grid.scrollToItem(0)
                if (search.isNotEmpty()) delay(350)
            }
            val page = withContext(Dispatchers.IO) { MineSkinCatalog.page(after, search.trim()) }
            entries = (entries + page.items).distinctBy { it.id }
            after = page.next?.takeIf(cursors::add)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { failure = e.localizedMessage ?: "Could not load MineSkin." }
        finally { loading = false }
    }
    val nearEnd by remember { derivedStateOf {
        val info = grid.layoutInfo
        info.totalItemsCount > 0 && (info.visibleItemsInfo.lastOrNull()?.index ?: -1) >= info.totalItemsCount - 4
    } }
    LaunchedEffect(nearEnd,after,loading,failure) {
        if (nearEnd && after != null && !loading && failure == null) request++
    }
    Column {
        OutlinedTextField(value=search, onValueChange={ if (it.length <= 32) search = it },
            singleLine=true,label={ Text("Search MineSkin") },modifier=Modifier.fillMaxWidth())
        LazyVerticalGrid(columns=GridCells.Adaptive(140.dp),state=grid,modifier=Modifier.fillMaxSize(),
            contentPadding=PaddingValues(top=8.dp,bottom=24.dp),
            horizontalArrangement=Arrangement.spacedBy(12.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            items(entries,key={ it.id }) { entry ->
                TextureCard(TextureType.SKIN,entry,false,{ onApply(entry) })
            }
            item(span={ GridItemSpan(maxLineSpan) }) {
                when {
                    loading -> LinearProgressIndicator(modifier=Modifier.fillMaxWidth())
                    failure != null -> Column {
                        Text(failure.orEmpty())
                        TextButton(onClick={ request++ }) { Text("Retry") }
                    }
                    after != null -> TextButton(onClick={ request++ }) { Text("Load more skins") }
                    entries.isEmpty() -> Text("No matching public skins.")
                }
            }
        }
    }
}
