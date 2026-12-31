package io.insaneclient.serverskin.mixin;

import com.mojang.brigadier.tree.CommandNode;
import io.insaneclient.serverskin.JoinSkinCommand;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientPacketListener;
import net.minecraft.network.protocol.game.ClientboundCommandsPacket;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(ClientPacketListener.class)
abstract class ServerCommandsMixin {
    @Unique private final JoinSkinCommand insaneclient_skin = new JoinSkinCommand();

    @Inject(method = "handleCommands", at = @At("RETURN"))
    private void insaneclient_applySkin(ClientboundCommandsPacket packet, CallbackInfo callback) {
        Minecraft client = Minecraft.getInstance();
        ClientPacketListener connection = (ClientPacketListener) (Object) this;
        if (client.getConnection() != connection || client.getCurrentServer() == null || client.hasSingleplayerServer()) return;

        CommandNode<?> skin = connection.getCommands().getRoot().getChild("skin");
        String configured = System.getProperty(JoinSkinCommand.PROPERTY);
        if (configured == null) configured = JoinSkinCommand.fromPreset(System.getProperty("insaneclient.serverSkinPreset"));
        String command = insaneclient_skin.onCommands(configured,
                skin != null && skin.getChild("url") != null, skin != null && skin.getChild("set") != null);
        if (command != null) connection.sendCommand(command);
    }
}
