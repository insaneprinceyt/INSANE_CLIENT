package io.insaneclient.serverskin;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** One instance per play connection. The only supported action is setting the player's own skin. */
public final class JoinSkinCommand {
    public static final String PROPERTY = "insaneclient.serverSkin";
    private static final Pattern PLAYER = Pattern.compile("[A-Za-z0-9_]{3,16}");
    private static final Pattern SET = Pattern.compile("/?skin +set +([A-Za-z0-9_]{3,16})");
    private static final String URL = "(?:https://minesk\\.in/[A-Za-z0-9_-]{1,64}"
            + "|https?://textures\\.minecraft\\.net/texture/[A-Fa-f0-9]{32,64}"
            + "|skinsrestorer-axolotl://[A-Za-z0-9_./+=:-]{1,180})";
    private static final Pattern COMMAND = Pattern.compile(
            "/?skin +url +(?:\"(" + URL + ")\"|(" + URL + "))(?: +(classic|slim))?");
    private boolean sent;

    public static String normalize(String value) {
        if (value == null || value.length() > 256 || value.chars().anyMatch(Character::isISOControl)) return null;
        String input = value.trim();
        if (PLAYER.matcher(input).matches()) return "skin set " + input;
        Matcher username = SET.matcher(input);
        if (username.matches()) return "skin set " + username.group(1);
        Matcher match = COMMAND.matcher(input);
        if (!match.matches()) return null;
        String url = match.group(1) == null ? match.group(2) : match.group(1);
        if (url.startsWith("http://")) url = "https://" + url.substring(7);
        String model = match.group(3);
        return "skin url \"" + url + "\"" + (model == null ? "" : " " + model);
    }

    /** Compact value for launchers whose JVM argument field splits at spaces. */
    public static String fromPreset(String preset) {
        if (preset == null || preset.length() > 240) return null;
        if (PLAYER.matcher(preset).matches()) return "skin set " + preset;
        int split = preset.indexOf(',');
        if (split < 0) return null;
        String model = preset.substring(0, split);
        if (!model.equals("slim") && !model.equals("classic")) return null;
        return normalize("skin url \"" + preset.substring(split + 1) + "\" " + model);
    }

    public String onCommands(String configured, boolean offersUrl, boolean offersSet) {
        if (sent) return null;
        String command = normalize(configured);
        if (command == null || !(command.startsWith("skin set ") ? offersSet : offersUrl)) return null;
        sent = true;
        return command;
    }
}
