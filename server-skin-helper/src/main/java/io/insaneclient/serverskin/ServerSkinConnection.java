package io.insaneclient.serverskin;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.ParseResults;
import com.mojang.brigadier.tree.CommandNode;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.util.logging.Logger;

/** Resolves the public game APIs available on this play connection, after vanilla applies its command tree. */
public final class ServerSkinConnection {
    private final JoinSkinCommand choice = new JoinSkinCommand();
    private boolean finished;

    public void apply(Object listener) {
        if (finished) return;
        String configured = System.getProperty(JoinSkinCommand.PROPERTY);
        if (configured == null) configured = JoinSkinCommand.fromPreset(System.getProperty("insaneclient.serverSkinPreset"));
        if (configured == null) return;
        try {
            apply(listener, configured);
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            // An optional cosmetic must never turn a missing game API into a packet-handler error.
            Throwable cause = e instanceof InvocationTargetException ? e.getCause() : e;
            if (cause instanceof VirtualMachineError) throw (VirtualMachineError) cause;
            if (cause instanceof ThreadDeath) throw (ThreadDeath) cause;
            finished = true;
            Logger.getLogger("INSANE CLIENT").warning("Automatic skin unavailable on this connection: " + cause);
        }
    }

    private void apply(Object listener, String configured) throws ReflectiveOperationException {
        ClassLoader loader = listener.getClass().getClassLoader();
        Class<?> clientType;
        boolean intermediary;
        try {
            clientType = Class.forName("net.minecraft.class_310", false, loader);
            intermediary = true;
        } catch (ClassNotFoundException namedRuntime) {
            clientType = Class.forName("net.minecraft.client.Minecraft", false, loader);
            intermediary = false;
        }
        Object client = clientType.getMethod(intermediary ? "method_1551" : "getInstance").invoke(null);
        if (clientType.getMethod(intermediary ? "method_1562" : "getConnection").invoke(client) != listener ||
                clientType.getMethod(intermediary ? "method_1558" : "getCurrentServer").invoke(client) == null ||
                Boolean.TRUE.equals(clientType.getMethod(intermediary ? "method_1496" : "hasSingleplayerServer").invoke(client))) return;

        Class<?> connectionType = Class.forName(intermediary ? "net.minecraft.class_634" :
                "net.minecraft.client.multiplayer.ClientPacketListener", false, loader);
        CommandNode<?> skin = commandRoot(listener, connectionType, intermediary).getChild("skin");
        if (skin == null) return;
        String command = choice.onCommands(configured, skin.getChild("url") != null, skin.getChild("set") != null);
        if (command == null) return;
        finished = true;

        Object sender = listener;
        Method send;
        if (!intermediary) {
            send = connectionType.getMethod("sendCommand", String.class);
        } else {
            try {
                send = connectionType.getMethod("method_45730", String.class);
            } catch (NoSuchMethodException before1193) {
                sender = clientType.getField("field_1724").get(client);
                if (sender == null) return;
                Class<?> playerType = Class.forName("net.minecraft.class_746", false, loader);
                try {
                    send = playerType.getMethod("method_44099", String.class);
                } catch (NoSuchMethodException before119) {
                    send = playerType.getMethod("method_3142", String.class);
                    command = "/" + command;
                }
            }
        }
        send.invoke(sender, command);
    }

    private static CommandNode<?> commandRoot(Object connection, Class<?> connectionType, boolean intermediary)
            throws ReflectiveOperationException {
        Method getCommands;
        try {
            getCommands = connectionType.getMethod(intermediary ? "method_2886" : "getCommands");
        } catch (NoSuchMethodException newerCommandTree) {
            if (intermediary) throw newerCommandTree;
            // Newer named clients carry the advertised tree in their shared suggestion box.
            Object box = connectionType.getMethod("commandSuggestions").invoke(connection);
            Method getContext = connectionType.getMethod("getSuggestionsProvider");
            Object parsed = box.getClass().getMethod("parse", String.class, getContext.getReturnType())
                    .invoke(box, "", getContext.invoke(connection));
            ParseResults<?> results = (ParseResults<?>) parsed.getClass().getMethod("parseResults").invoke(parsed);
            return results.getContext().getRootNode();
        }
        return ((CommandDispatcher<?>) getCommands.invoke(connection)).getRoot();
    }
}
