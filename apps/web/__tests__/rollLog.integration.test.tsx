/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import {
    GUEST_NAMESPACE,
    MAX_LOCAL_ROLL_LOGS,
    deleteLocalDbForTests,
    getLocalDb,
    resetLocalDbRegistryForTests,
} from "../lib/localDb";
import type {
    PullChangesResult,
    PushRollResult,
    SyncRemoteTransport,
} from "../lib/sync/engine";
import type { RollLogEntry } from "../lib/sync/events";
import {
    buildDeathSaveRollRequest,
    buildHealRollRequest,
    buildHitDieRollRequest,
} from "../lib/roll/buildRollRequest";
import type { RollRequest } from "../lib/roll/rollRequest.types";
import {
    RollAssistantProvider,
    useRollAssistant,
} from "../components/characters/PlayerSheet/roll/RollAssistantProvider";
import { DiceRollAssistant } from "../components/characters/PlayerSheet/roll/DiceRollAssistant";
import {
    bindSyncRuntime,
    flushPendingCharacterPersistence,
    resetCharacterSyncRuntimeForTests,
    useCharacterStore,
} from "../store/useCharacterStore";
import { useContentLocale } from "../store/useContentLocale";
import enMessages from "../messages/en.json";

const FIGHTER_FORM = {
    name: "Garrick",
    ac: 16,
    race: "human",
    characterClass: "fighter",
    level: 2,
    attributes: [
        { name: "strength", value: 16 },
        { name: "dexterity", value: 12 },
        { name: "constitution", value: 14 },
        { name: "intelligence", value: 10 },
        { name: "wisdom", value: 10 },
        { name: "charisma", value: 10 },
    ],
};

function RollTrigger({ request }: { request: RollRequest }) {
    const { openRollRequest } = useRollAssistant();
    return (
        <button type="button" onClick={() => openRollRequest(request)}>
            open-roll
        </button>
    );
}

function renderAssistant(ui: ReactElement) {
    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            {ui}
        </NextIntlClientProvider>
    );
}

describe("Roll log integration (DiceRollAssistant + recordRollLog + Dexie)", () => {
    const namespacesToClean = new Set<string>([GUEST_NAMESPACE]);

    beforeEach(async () => {
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        for (const ns of namespacesToClean) {
            await deleteLocalDbForTests(ns);
        }
        namespacesToClean.clear();
        namespacesToClean.add(GUEST_NAMESPACE);
        useContentLocale.setState({ contentLocale: "en" });
    });

    afterAll(async () => {
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        for (const ns of namespacesToClean) {
            await deleteLocalDbForTests(ns);
        }
    });

    it("records rolledOffline: true in guest mode and links rollLogId on HIT_DIE_SPENT, VITALITY_HEAL, and DEATH_SAVE_SET", async () => {
        const user = userEvent.setup();

        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(FIGHTER_FORM, "player", "dnd");
        });
        const char = useCharacterStore.getState().characters[0];

        // Take some damage so hit die and heal apply
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 10 });
        });

        // 1) Hit die roll via DiceRollAssistant
        const hitDieReq = buildHitDieRollRequest(char.id, "Hit Die", 10);
        const { unmount: unmountHitDie } = renderAssistant(
            <RollAssistantProvider characterId={char.id}>
                <RollTrigger request={hitDieReq} />
                <DiceRollAssistant onDismiss={() => undefined} />
            </RollAssistantProvider>
        );
        await user.click(screen.getByRole("button", { name: "open-roll" }));
        await user.click(screen.getByRole("button", { name: "6" }));
        unmountHitDie();

        // 2) Heal roll via DiceRollAssistant
        const healReq = buildHealRollRequest({
            characterId: char.id,
            id: "heal-potion",
            label: "Potion of Healing",
            dice: "1d4",
            flat: 2,
        });
        const { unmount: unmountHeal } = renderAssistant(
            <RollAssistantProvider characterId={char.id}>
                <RollTrigger request={healReq} />
                <DiceRollAssistant onDismiss={() => undefined} />
            </RollAssistantProvider>
        );
        await user.click(screen.getByRole("button", { name: "open-roll" }));
        await user.click(screen.getByRole("button", { name: "3" }));
        unmountHeal();

        // 3) Drop to 0 HP and confirm death save via DiceRollAssistant
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 99 });
        });
        const deathSaveReq = buildDeathSaveRollRequest(char.id, "Death Save");
        const { unmount: unmountDeath } = renderAssistant(
            <RollAssistantProvider characterId={char.id}>
                <RollTrigger request={deathSaveReq} />
                <DiceRollAssistant onDismiss={() => undefined} />
            </RollAssistantProvider>
        );
        await user.click(screen.getByRole("button", { name: "open-roll" }));
        await user.click(screen.getByRole("button", { name: "14" }));
        await user.click(screen.getByRole("button", { name: /Success/i }));
        unmountDeath();

        await flushPendingCharacterPersistence();

        const db = getLocalDb(GUEST_NAMESPACE);
        const rolls = await db.rollLogs.toArray();
        const events = await db.localEvents.orderBy("localSeq").toArray();

        expect(rolls).toHaveLength(3);
        expect(rolls.every((r) => r.rolledOffline === true)).toBe(true);

        const hitDieRoll = rolls.find((r) => r.rollKind === "hit_die");
        const healRoll = rolls.find((r) => r.rollKind === "heal");
        const deathSaveRoll = rolls.find((r) => r.rollKind === "death_save");

        expect(hitDieRoll).toBeDefined();
        expect(healRoll).toBeDefined();
        expect(deathSaveRoll).toBeDefined();

        const hitDieEvent = events.find((e) => e.type === "HIT_DIE_SPENT");
        const healEvent = events.find((e) => e.type === "VITALITY_HEAL");
        const deathSaveEvent = events.find((e) => e.type === "DEATH_SAVE_SET");

        expect(
            hitDieEvent?.type === "HIT_DIE_SPENT" &&
                hitDieEvent.payload.rollLogId
        ).toBe(hitDieRoll?.id);
        expect(
            healEvent?.type === "VITALITY_HEAL" && healEvent.payload.rollLogId
        ).toBe(healRoll?.id);
        expect(
            deathSaveEvent?.type === "DEATH_SAVE_SET" &&
                deathSaveEvent.payload.mode === "outcome" &&
                deathSaveEvent.payload.rollLogId
        ).toBe(deathSaveRoll?.id);
    });

    it("records rolledOffline: false when authenticated & online and pushes via transport.pushRoll", async () => {
        const ns = "user-roll-online";
        namespacesToClean.add(ns);

        const pushRoll = jest.fn<Promise<PushRollResult>, [RollLogEntry]>(
            async () => ({
                status: "applied" as const,
                seq: 42,
            })
        );
        const transport: SyncRemoteTransport = {
            pushEvent: jest.fn(async () => ({
                status: "applied" as const,
                seq: 1,
                version: 1,
            })),
            pushRoll,
            pullChangesSince: jest.fn(
                async (): Promise<PullChangesResult> => ({
                    events: [],
                    rolls: [],
                    snapshots: [],
                    deletedCharacterIds: [],
                    maxEventSeq: 0,
                    maxRollSeq: 0,
                })
            ),
        };

        const engine = await bindSyncRuntime({
            namespace: ns,
            actorId: ns,
            transport,
            isOnline: () => true,
        });

        const entry = useCharacterStore.getState().recordRollLog({
            characterId: null,
            rollKind: "check",
            label: "Perception",
            payload: {
                notation: "1d20+3",
                dice: [{ sides: 20, result: 15, kept: true }],
                modifiers: [{ label: "perception", value: 3 }],
                mode: "normal",
                total: 18,
            },
        });

        expect(entry.rolledOffline).toBe(false);

        await flushPendingCharacterPersistence();
        await engine.push();

        expect(pushRoll).toHaveBeenCalledTimes(1);
        expect(pushRoll.mock.calls[0][0].id).toBe(entry.id);

        const db = getLocalDb(ns);
        const stored = await db.rollLogs.get(entry.id);
        expect(stored?.rolledOffline).toBe(false);
        expect(stored?.seq).toBe(42);
    });

    it("enforces the 50-roll local retention cap (MAX_LOCAL_ROLL_LOGS)", async () => {
        const totalRolls = MAX_LOCAL_ROLL_LOGS + 10;
        for (let i = 0; i < totalRolls; i++) {
            useCharacterStore.getState().recordRollLog({
                characterId: null,
                rollKind: "custom",
                label: `Roll #${i + 1}`,
                payload: {
                    notation: "1d20",
                    dice: [{ sides: 20, result: (i % 20) + 1, kept: true }],
                    total: (i % 20) + 1,
                },
            });
        }

        await flushPendingCharacterPersistence();

        const db = getLocalDb(GUEST_NAMESPACE);
        const stored = await db.rollLogs.toArray();
        expect(stored).toHaveLength(MAX_LOCAL_ROLL_LOGS);
        expect(stored.some((r) => r.label === `Roll #${totalRolls}`)).toBe(true);
        expect(stored.some((r) => r.label === "Roll #1")).toBe(false);
    });
});
