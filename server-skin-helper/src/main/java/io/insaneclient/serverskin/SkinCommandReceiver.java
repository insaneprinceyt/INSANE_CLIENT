package io.insaneclient.serverskin;

/** Implemented only by the play listener; configuration packets must never send chat. */
public interface SkinCommandReceiver {
    void insaneclient_checkSkinCommand();
}
