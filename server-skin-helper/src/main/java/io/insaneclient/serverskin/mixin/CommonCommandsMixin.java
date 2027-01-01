package io.insaneclient.serverskin.mixin;

import io.insaneclient.serverskin.SkinCommandReceiver;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Pseudo;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Pseudo
@Mixin(targets = "net.minecraft.client.multiplayer.ClientCommonPacketListenerImpl", remap = false)
abstract class CommonCommandsMixin {
    @Inject(method = "handleCommands(Lnet/minecraft/network/protocol/game/ClientboundCommandsPacket;)V",
            at = @At("RETURN"), require = 0, remap = false)
    private void insaneclient_afterCommonCommands(CallbackInfo callback) {
        if ((Object) this instanceof SkinCommandReceiver) {
            ((SkinCommandReceiver) (Object) this).insaneclient_checkSkinCommand();
        }
    }
}
