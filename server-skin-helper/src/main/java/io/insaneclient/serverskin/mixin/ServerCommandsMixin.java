package io.insaneclient.serverskin.mixin;

import io.insaneclient.serverskin.ServerSkinConnection;
import io.insaneclient.serverskin.SkinCommandReceiver;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Pseudo
@Mixin(targets = {"net.minecraft.class_634", "net.minecraft.client.multiplayer.ClientPacketListener"}, remap = false)
abstract class ServerCommandsMixin implements SkinCommandReceiver {
    @Unique private ServerSkinConnection insaneclient_skin;

    @Inject(method = {
            "method_11145(Lnet/minecraft/class_2641;)V",
            "handleCommands(Lnet/minecraft/network/protocol/game/ClientboundCommandsPacket;)V",
            "handleLogin(Lnet/minecraft/network/protocol/game/ClientboundLoginPacket;)V"
    }, at = @At("RETURN"), require = 0, remap = false)
    private void insaneclient_applySkin(CallbackInfo callback) {
        insaneclient_checkSkinCommand();
    }

    @Override
    public void insaneclient_checkSkinCommand() {
        if (insaneclient_skin == null) insaneclient_skin = new ServerSkinConnection();
        insaneclient_skin.apply(this);
    }
}
