"use client";

import { useCharacterStore } from "@/store/useCharacterStore";
import { useParams } from "next/navigation";
import { DynamicForm } from "@/components/forms/DynamicForm";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { createDynamicSchema } from "@/lib/schema/zodDynamic";
import { presets } from "@/presets";
import { Button } from "@/components/ui/button";
import Link from "next/link";

export default function EditEnemy() {
    const params = useParams<{ id: string}>();
    const id = params.id;

    const updateCharacter = useCharacterStore((state) => state.updateCharacter);
    const getFormDefaults = useCharacterStore((state) => state.getFormDefaults);
    const characters = useCharacterStore((state) => state.characters);

    const character = characters.find((c) => c.id === id);
    const formDefaults = character ? getFormDefaults(id) : undefined;

    // Hooks must run unconditionally; fall back to safe values until the character resolves.
    const characterSystem = character?.system ?? "dnd";
    const characterType = character?.type ?? "enemy";
    const presetData = presets[characterSystem].presetData;

    const schema = createDynamicSchema(presetData.characters.schema, characterType);
    const fields = [...presetData.characters.fields.common, ...(presetData.characters.fields[characterType] || [])];

    const form = useForm({
        resolver: zodResolver(schema),
        defaultValues: formDefaults ?? {},
    });

    if (!character) return <p>Character not found</p>;
    if (!formDefaults) return <p>Character not found</p>;

    return (
        <div className="gap-2">
            <Button asChild variant={"destructive"} className="font-semibold mt-2 mb-4">
                <Link href={"/characters/enemy"}>Return</Link>
            </Button>
            <DynamicForm 
                form={form}
                fields={fields}
                onSubmit={(data) => updateCharacter(id, data)}
            />
        </div>
    );
}
