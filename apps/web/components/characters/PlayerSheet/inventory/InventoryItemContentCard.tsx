"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { getEquipmentSlots, getItem, isItemEquippable } from "@rpv/content";
import type { CharacterInventory } from "@rpv/domain";
import {
    buildWeaponActionForEquippedSlot,
    isWeaponSlotId,
} from "@/lib/character/combatActions";
import { findConsumableAction } from "@/lib/character/consumableActions";
import {
    formatInventoryItemTitle,
    type InventoryDisplayRow,
} from "@/lib/character/inventoryDisplay";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { performConsumableUse } from "@/lib/character/useConsumable";
import {
    buildItemContentModel,
    type ItemContentFormatters,
} from "@/lib/content/buildItemContentModel";
import {
    buildWeaponContentModel,
    type WeaponContentFormatters,
} from "@/lib/content/buildWeaponContentModel";
import type { ContentUseActionSpec } from "@/lib/content/contentDetail.types";
import { contentRepo } from "@/lib/content/contentRepository";
import { itemLacksArmorProficiency } from "@/lib/character/armorProficiencyWarning";
import { isInventorySlugEquippable } from "@/lib/character/inventoryEquipActions";
import { isAttuned, itemRequiresAttunement } from "@/lib/character/inventory";
import {
    buildWeaponAttackOnlyRollRequest,
    buildWeaponDamageRollRequest,
} from "@/lib/roll/buildRollRequest";
import { ContentActionCard } from "@/components/content/ContentActionCard";
import { useRollAssistant } from "../roll/RollAssistantProvider";
import { selectStoredCharacter, useCharacterStore } from "@/store/useCharacterStore";
import { useContentLocale } from "@/store/useContentLocale";
import { InventoryAttuneButton } from "./InventoryAttuneButton";
import { InventoryEquipMenu } from "./InventoryEquipMenu";

type InventoryItemContentCardProps = {
    row: InventoryDisplayRow;
    stored: StoredCharacter;
    inventory: CharacterInventory;
};

export function InventoryItemContentCard({
    row,
    stored,
    inventory,
}: InventoryItemContentCardProps) {
    const t = useTranslations("playerSheet.inventory");
    const tRoot = useTranslations();
    const tCombat = useTranslations("playerSheet.combat");
    const tVitality = useTranslations("playerSheet.vitality");
    const tContentDetail = useTranslations("contentDetail");
    const tItems = useTranslations("items");
    const tSpells = useTranslations("spells");
    const tAbilities = useTranslations("abilities");
    const tSlots = useTranslations("equipmentSlots");
    const contentLocale = useContentLocale((state) => state.contentLocale);
    const setBagQuantity = useCharacterStore((state) => state.setBagQuantity);
    const consumeInventoryItem = useCharacterStore(
        (state) => state.useInventoryItem
    );
    const spendItemCharges = useCharacterStore(
        (state) => state.spendItemCharges
    );
    const deleteInventoryItem = useCharacterStore(
        (state) => state.deleteInventoryItem
    );
    const unequipItemToBag = useCharacterStore(
        (state) => state.unequipItemToBag
    );
    const setCharacterSession = useCharacterStore(
        (state) => state.setCharacterSession
    );
    const getResolvedStats = useCharacterStore((state) => state.getResolvedStats);
    const { openRollRequest } = useRollAssistant();

    const itemEntry = getItem(row.slug, stored.system, contentLocale);
    const resolved = getResolvedStats(stored.id);
    const bagQuantity = inventory.bag
        .filter((stack) => stack.slug === row.slug)
        .reduce((total, stack) => total + stack.quantity, 0);
    const equippedCount =
        Object.values(inventory.equipped).filter((slug) => slug === row.slug)
            .length +
        Object.values(inventory.equippedMulti ?? {}).reduce(
            (total, slugs) =>
                total + slugs.filter((slug) => slug === row.slug).length,
            0
        );
    // Equipped rows are stored as qty 1 per slot; show owned total (bag + equipped).
    const displayQuantity = row.equipped
        ? bagQuantity + equippedCount
        : row.quantity;
    const showEquipMenu =
        row.equipped ||
        (itemEntry
            ? isItemEquippable(itemEntry)
            : isInventorySlugEquippable(row.slug, stored.system));

    const consumableAction = useMemo(() => {
        if (!resolved || row.equipped) {
            return undefined;
        }
        return findConsumableAction(
            stored,
            resolved,
            row.slug,
            0,
            contentLocale
        );
    }, [contentLocale, resolved, row.equipped, row.slug, stored]);

    const itemFormatters = useMemo<ItemContentFormatters>(
        () => ({
            missingValue: "—",
            useLabel: tCombat("use"),
            requiresAttunementLabel: t("requiresAttunementBadge"),
            spell: {
                tSpells: (key, values) => tSpells(key, values),
                tAbilities: (key) => tAbilities(key),
                tContentDetail: (key) => tContentDetail(key),
                tUse: () => tCombat("use"),
                tRitual: () => tCombat("castAsRitual"),
                missingValue: "—",
            },
        }),
        [t, tAbilities, tCombat, tContentDetail, tSpells]
    );
    const weaponFormatters = useMemo<WeaponContentFormatters>(
        () => ({
            tItems: (key, values) => tItems(key, values),
            missingValue: "—",
        }),
        [tItems]
    );

    const slotLabel = useMemo(() => {
        if (!row.slotId) {
            return undefined;
        }
        const slot = getEquipmentSlots(stored.system).find(
            (entry) => entry.id === row.slotId
        );
        return slot ? tRoot(slot.labelKey) : row.slotId;
    }, [row.slotId, stored.system, tRoot]);

    const weaponAction = useMemo(() => {
        if (
            !row.equipped ||
            row.multiEquipped ||
            !row.slotId ||
            !isWeaponSlotId(row.slotId) ||
            !resolved ||
            !itemEntry?.weapon
        ) {
            return null;
        }

        return buildWeaponActionForEquippedSlot(
            stored,
            resolved,
            row.slotId,
            row.slug,
            contentLocale
        );
    }, [
        contentLocale,
        itemEntry?.weapon,
        resolved,
        row.equipped,
        row.multiEquipped,
        row.slotId,
        row.slug,
        stored,
    ]);

    const lacksArmorProficiency = Boolean(
        row.equipped &&
            itemEntry &&
            itemLacksArmorProficiency(itemEntry, stored.grants ?? [])
    );

    const needsAttunement = itemRequiresAttunement(row.slug, stored.system);
    const attuned = isAttuned(inventory, row.slug);
    const attunementInactive =
        needsAttunement && row.equipped && !row.multiEquipped && !attuned;
    const attunementBadges = useMemo<
        Array<{ label: string; variant?: "default" | "muted" }>
    >(() => {
        if (!needsAttunement) {
            return [];
        }
        if (attuned) {
            return [{ label: t("attunedBadge") }];
        }
        if (attunementInactive) {
            return [{ label: t("attunementInactive") }];
        }
        return [{ label: t("requiresAttunementBadge"), variant: "muted" }];
    }, [attunementInactive, attuned, needsAttunement, t]);

    const { summary, detail } = useMemo(() => {
        const titled = (name: string) =>
            formatInventoryItemTitle(name, displayQuantity, row.charges);

        if (weaponAction) {
            const handLabel =
                weaponAction.slotId === "melee-main"
                    ? tSlots("meleeMain")
                    : weaponAction.slotId === "melee-off"
                      ? tSlots("meleeOff")
                      : weaponAction.slotId === "ranged-main"
                        ? tSlots("rangedMain")
                        : tSlots("rangedOff");
            const models = buildWeaponContentModel(
                {
                    weapon: weaponAction,
                    itemEntry: itemEntry ?? undefined,
                    slotLabel: handLabel,
                },
                weaponFormatters
            );
            const title = titled(models.summary.title);
            const quantityRow = {
                labelKey: "quantity",
                value: String(displayQuantity),
                quantityControls: true as const,
            };
            const detailRows = [
                ...(models.detail.sections[0]?.rows ?? []),
                quantityRow,
            ];
            const badges = [
                ...models.summary.badges,
                ...(lacksArmorProficiency
                    ? [{ label: tCombat("armorNotProficient") }]
                    : []),
                ...attunementBadges,
            ];
            return {
                summary: { ...models.summary, title, badges },
                detail: {
                    ...models.detail,
                    title,
                    sections: [{ rows: detailRows }],
                },
            };
        }

        const badges: Array<{ label: string; variant?: "default" | "muted" }> =
            [];
        if (slotLabel) {
            badges.push({ label: slotLabel, variant: "muted" });
        } else if (itemEntry?.category?.name) {
            badges.push({
                label: itemEntry.category.name,
                variant: "muted",
            });
        }
        if (lacksArmorProficiency) {
            badges.push({ label: tCombat("armorNotProficient") });
        }
        badges.push(...attunementBadges);

        const catalogEntry =
            consumableAction?.spell != null
                ? contentRepo(stored.system).getSpell(
                      consumableAction.spell.slug,
                      contentLocale
                  )
                : undefined;

        const models = buildItemContentModel(
            {
                id: row.key,
                itemEntry,
                fallbackTitle: row.slug,
                badges,
                quantity: displayQuantity,
                consumableSpell:
                    consumableAction?.spell != null
                        ? {
                              spell: consumableAction.spell,
                              catalogEntry,
                              depleted: consumableAction.depleted,
                          }
                        : undefined,
                consumableUse:
                    consumableAction != null &&
                    consumableAction.useEffect.kind !== "cast_spell"
                        ? { depleted: consumableAction.depleted }
                        : undefined,
            },
            itemFormatters
        );
        const title = titled(models.summary.title);
        return {
            summary: { ...models.summary, title },
            detail: { ...models.detail, title },
        };
    }, [
        consumableAction,
        contentLocale,
        displayQuantity,
        itemEntry,
        itemFormatters,
        row.key,
        row.slug,
        slotLabel,
        stored.system,
        tSlots,
        weaponAction,
        weaponFormatters,
        lacksArmorProficiency,
        attunementBadges,
        tCombat,
    ]);

    const handleUse = (useAction: ContentUseActionSpec) => {
        if (weaponAction && useAction.kind === "roll") {
            if (useAction.role === "damage") {
                const request = buildWeaponDamageRollRequest(weaponAction);
                if (request) {
                    openRollRequest(request);
                }
                return;
            }

            const request = buildWeaponAttackOnlyRollRequest(weaponAction);
            if (request) {
                openRollRequest(request);
            }
            return;
        }

        if (!consumableAction) {
            return;
        }

        const allUseActions =
            summary.useActions ??
            (summary.useAction ? [summary.useAction] : []);

        performConsumableUse({
            action: consumableAction,
            useAction,
            allUseActions,
            system: stored.system,
            locale: contentLocale,
            characterId: stored.id,
            openRollRequest,
            consume: (slug, quantity) =>
                consumeInventoryItem(stored.id, slug, quantity),
            spendCharges: (instanceId, amount) =>
                spendItemCharges(stored.id, instanceId, amount),
            applyCondition: (conditionRef) => {
                const current =
                    selectStoredCharacter(
                        useCharacterStore.getState(),
                        stored.id
                    )?.session?.activeConditions ?? [];
                if (current.includes(conditionRef)) {
                    return;
                }
                setCharacterSession(stored.id, {
                    activeConditions: [...current, conditionRef],
                });
            },
            setConcentration: (payload) =>
                setCharacterSession(stored.id, {
                    concentratingOn: payload,
                }),
            castLabel:
                useAction.role === "ritual" ? tCombat("castAsRitual") : undefined,
            conditionAppliedToast: (label) =>
                toast(
                    tVitality("consumableManualToast", { label })
                ),
        });
    };

    const handleAdjustQuantity = (delta: -1 | 1) => {
        const nextOwned = Math.max(0, displayQuantity + delta);

        if (row.equipped && row.slotId && nextOwned < equippedCount) {
            unequipItemToBag(
                stored.id,
                row.slotId,
                nextOwned,
                row.multiEquipped ? row.slug : undefined
            );
            return;
        }

        const nextBag = row.equipped
            ? Math.max(0, nextOwned - equippedCount)
            : nextOwned;
        setBagQuantity(stored.id, row.slug, nextBag);
    };

    const handleDelete = () => {
        if (row.equipped && row.slotId) {
            deleteInventoryItem(stored.id, {
                slug: row.slug,
                slotId: row.slotId,
                multiEquipped: row.multiEquipped,
            });
            return;
        }
        deleteInventoryItem(stored.id, { slug: row.slug });
    };

    const equippedStatus =
        row.equipped && showEquipMenu ? (
            <InventoryEquipMenu
                row={row}
                stored={stored}
                inventory={inventory}
                size="status"
            />
        ) : null;
    const equipMenuCard =
        showEquipMenu || needsAttunement ? (
            <>
                {needsAttunement ? (
                    <InventoryAttuneButton
                        slug={row.slug}
                        stored={stored}
                        inventory={inventory}
                        size="card"
                    />
                ) : null}
                {showEquipMenu && !row.equipped ? (
                    <InventoryEquipMenu
                        row={row}
                        stored={stored}
                        inventory={inventory}
                        size="card"
                    />
                ) : null}
            </>
        ) : undefined;
    const equipMenuFooter =
        showEquipMenu || needsAttunement ? (
            <>
                {needsAttunement ? (
                    <InventoryAttuneButton
                        slug={row.slug}
                        stored={stored}
                        inventory={inventory}
                        size="footer"
                    />
                ) : null}
                {showEquipMenu ? (
                    <InventoryEquipMenu
                        row={row}
                        stored={stored}
                        inventory={inventory}
                        size="footer"
                    />
                ) : null}
            </>
        ) : undefined;

    return (
        <ContentActionCard
            summary={summary}
            detail={detail}
            expandLabel={tContentDetail("expand", { title: summary.title })}
            onUse={
                summary.useActions?.length || summary.useAction
                    ? handleUse
                    : undefined
            }
            headerActions={equipMenuCard}
            belowTitle={equippedStatus}
            quantityHandlers={{
                onAdjustQuantity: handleAdjustQuantity,
                canDecrementQuantity: displayQuantity > 0,
                canIncrementQuantity: true,
                decreaseLabel: t("decreaseQuantity"),
                increaseLabel: t("increaseQuantity"),
            }}
            onDelete={handleDelete}
            deleteLabel={t("deleteItem")}
            equipActions={equipMenuFooter}
            data-testid={`inventory-card-${row.key}`}
        />
    );
}
