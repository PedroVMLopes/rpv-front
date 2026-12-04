"use client";

import {
    Form,
    FormField,
    FormItem,
    FormLabel,
    FormControl,
    FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { FormProvider, type FieldValues, type UseFormReturn } from "react-hook-form";
import { useTranslations } from "next-intl";
import CommonFields from "./CommonFields";
import { SystemKey } from "@/presets";
import PlayerFields from "./PlayerFields";

interface FieldConfig {
    name: string;
    label?: string;
    labelKey?: string;
    type: string;
    required?: boolean;
    defaultValue?: unknown;
    options?: string[];
}

interface CharacterFormProps {
    form: UseFormReturn<FieldValues>;
    fields: FieldConfig[];
    onSubmit?: (data: FieldValues) => void;
    system: SystemKey;
    type: string;
}

export default function CharacterForm({
    form,
    fields,
    onSubmit,
    system,
    type,
}: CharacterFormProps) {
    const t = useTranslations();
    const handleSubmit = form.handleSubmit((data) => {
        if (onSubmit) {
            onSubmit(data);
        }
    });

    return (
        <FormProvider {...form}>
            <form onSubmit={handleSubmit} className="space-y-6">

                {type === "player" ? <PlayerFields system={system} /> : ""}
                
                <CommonFields system={system} />

                <Button type="submit" className="w-full">
                    {t("common.save")}
                </Button>
            </form>
        </FormProvider>
    );
}
