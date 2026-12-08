/** Keep repeated combatant names distinguishable inside one encounter. */
export function withCombatantSuffix(
    name: string,
    existingNames: readonly string[]
): string {
    const base = name.trim();
    if (base.length === 0) return base;
    if (!existingNames.includes(base)) return base;
    let n = 2;
    while (existingNames.includes(`${base} ${n}`)) n += 1;
    return `${base} ${n}`;
}
