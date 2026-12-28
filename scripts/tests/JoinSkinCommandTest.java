import io.insaneclient.serverskin.JoinSkinCommand;

public class JoinSkinCommandTest {
    public static void main(String[] args) {
        String input = "/skin url \"https://minesk.in/abc123\" slim";
        String expected = input.substring(1);
        check(expected.equals(JoinSkinCommand.fromPreset("slim,https://minesk.in/abc123")));
        check(JoinSkinCommand.fromPreset("slim,https://minesk.in/abc123\" target") == null);
        check(JoinSkinCommand.fromPreset("other,https://minesk.in/abc123") == null);
        JoinSkinCommand first = new JoinSkinCommand();
        check(first.onCommands(input, false) == null);
        check(expected.equals(first.onCommands(input, true)));
        check(first.onCommands(input, true) == null);
        check(expected.equals(new JoinSkinCommand().onCommands(input, true)));
        check(new JoinSkinCommand().onCommands(null, true) == null);
        for (String invalid : new String[] {"/skin", "/say hi", input + " target", input + "\n/say hi",
                "/skin url https://minesk.in.example.com/abc", "/skin url https://minesk.in/abc?token=private"}) {
            check(JoinSkinCommand.normalize(invalid) == null);
        }
        check(JoinSkinCommand.normalize("/skin url skinsrestorer-axolotl://abc123 classic") != null);
        check(JoinSkinCommand.normalize("/skin url http://textures.minecraft.net/texture/" + "ab".repeat(32)).contains("https://"));
    }

    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("Join skin command regression");
    }
}
