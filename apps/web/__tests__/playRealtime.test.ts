import { subscribePlayTable } from "../lib/play/realtime";
import type { SupabaseBrowserClient } from "../lib/supabase/client";

type Binding = {
    event: string;
    schema: string;
    table: string;
    filter?: string;
};

class FakeChannel {
    bindings: Binding[] = [];
    handlers: Array<() => void> = [];
    subscribed = 0;

    on(
        _type: string,
        filter: Binding,
        callback: () => void
    ): this {
        this.bindings.push(filter);
        this.handlers.push(callback);
        return this;
    }

    subscribe(): this {
        this.subscribed += 1;
        return this;
    }

    emit(): void {
        for (const handler of this.handlers) handler();
    }
}

function clientFor(channel: FakeChannel) {
    const removeChannel = jest.fn(() => Promise.resolve("ok"));
    const channelName = jest.fn(() => channel);
    const client = {
        channel: channelName,
        removeChannel,
    } as unknown as SupabaseBrowserClient;
    return { client, channelName, removeChannel };
}

describe("subscribePlayTable", () => {
    it("subscribes only to the campaign tables when no sitting is open", () => {
        const channel = new FakeChannel();
        const { client, channelName } = clientFor(channel);
        const onChange = jest.fn();

        subscribePlayTable({
            campaignId: "camp",
            playSessionId: null,
            encounterId: null,
            onChange,
            client,
        });

        expect(channelName).toHaveBeenCalledWith("rpv:play:camp:none:none");
        expect(channel.subscribed).toBe(1);
        expect(channel.bindings).toEqual([
            {
                event: "*",
                schema: "public",
                table: "play_sessions",
                filter: "campaign_id=eq.camp",
            },
            {
                event: "*",
                schema: "public",
                table: "play_encounters",
                filter: "campaign_id=eq.camp",
            },
        ]);
    });

    it("adds the encounter rows and the session roll feed when both are open", () => {
        const channel = new FakeChannel();
        const { client } = clientFor(channel);

        subscribePlayTable({
            campaignId: "camp",
            playSessionId: "play-1",
            encounterId: "enc-1",
            onChange: jest.fn(),
            client,
        });

        expect(channel.bindings.map((binding) => binding.table)).toEqual([
            "play_sessions",
            "play_encounters",
            "play_encounter_participants",
            "play_encounter_combatants",
            "play_encounter_turns",
            "roll_log",
        ]);
        expect(
            channel.bindings
                .filter((binding) =>
                    binding.table.startsWith("play_encounter_")
                )
                .every((binding) => binding.filter === "play_encounter_id=eq.enc-1")
        ).toBe(true);
        expect(channel.bindings.find((binding) => binding.table === "roll_log")).toEqual({
            event: "*",
            schema: "public",
            table: "roll_log",
            filter: "play_session_id=eq.play-1",
        });
    });

    it("debounces bursty change hints into one refresh", () => {
        jest.useFakeTimers();
        const channel = new FakeChannel();
        const { client } = clientFor(channel);
        const onChange = jest.fn();

        subscribePlayTable({
            campaignId: "camp",
            playSessionId: "play-1",
            encounterId: null,
            onChange,
            client,
            debounceMs: 150,
        });

        channel.emit();
        channel.emit();
        expect(onChange).not.toHaveBeenCalled();
        jest.advanceTimersByTime(150);
        expect(onChange).toHaveBeenCalledTimes(1);
        jest.useRealTimers();
    });

    it("stops notifying after dispose and ignores a failed channel removal", async () => {
        const channel = new FakeChannel();
        const { client, removeChannel } = clientFor(channel);
        removeChannel.mockReturnValue(Promise.reject(new Error("socket gone")));
        const onChange = jest.fn();

        const subscription = subscribePlayTable({
            campaignId: "camp",
            playSessionId: "play-1",
            encounterId: null,
            onChange,
            client,
            debounceMs: 0,
        });

        channel.emit();
        expect(onChange).toHaveBeenCalledTimes(
            channel.bindings.length
        );

        subscription.dispose();
        subscription.dispose();
        channel.emit();

        expect(onChange).toHaveBeenCalledTimes(channel.bindings.length);
        expect(removeChannel).toHaveBeenCalledTimes(1);
        await expect(removeChannel.mock.results[0]?.value).rejects.toThrow(
            "socket gone"
        );
    });
});
