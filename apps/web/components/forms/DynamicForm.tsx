"use client";

import {
    Form,
    FormField,
    FormItem,
    FormLabel,
    FormControl,
    FormMessage
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { useEffect } from "react";
import { useTranslations } from "next-intl";

export type SelectOption = string | { value: string; label: string };

export interface FieldConfig {
    name: string;
    label?: string;
    /** Translation key for built-in systems; resolved against the active UI locale. */
    labelKey?: string;
    /** Optional helper text below the field (UI locale). */
    helperKey?: string;
    helperValues?: Record<string, string | number>;
    type: string;
    required?: boolean;
    disabled?: boolean;
    defaultValue?: unknown;
    options?: SelectOption[];
    order?: number;
    group?: string;
    inlineGroup?: string;
    attributes?: Array<{
        name: string;
        label?: string;
        labelKey?: string;
    }>;
    [x: string]: unknown;
}

interface DynamicFormProps {
    form: UseFormReturn<FieldValues>;
    fields: FieldConfig[];
    onSubmit?: (data: FieldValues) => void;
    hideSubmit?: boolean;
}

function normalizeSelectOption(option: SelectOption): { value: string; label: string } {
    if (typeof option === "string") {
        return { value: option, label: option };
    }

    return option;
}

export function DynamicForm({ form, fields, onSubmit, hideSubmit = false }: DynamicFormProps) {
    const t = useTranslations();

    /**
     * Built-in systems carry a `labelKey` resolved through the UI locale, while
     * user-authored systems (future) will carry a literal `label` in their own
     * language. Fall back to the raw field name so nothing renders blank.
     */
    const resolveLabel = (item: {
        label?: string;
        labelKey?: string;
        name?: string;
    }): string => {
        if (item.labelKey) return t(item.labelKey);
        if (item.label) return item.label;
        return item.name ?? "";
    };

    useEffect(() => {
        // Inicializa os atributos com valores padrão se não existirem
        const attributeGroupFields = fields.filter(field => field.type === "attributeGroup");
        attributeGroupFields.forEach(attField => {
            attField.attributes?.forEach((attribute, index) => {
                const currentName = form.getValues(`attributes.${index}.name`);
                const currentValue = form.getValues(`attributes.${index}.value`);
                
                if (!currentName) {
                    form.setValue(`attributes.${index}.name`, attribute.name);
                }
                if (currentValue === undefined || currentValue === null || currentValue === "") {
                    form.setValue(`attributes.${index}.value`, 10); // valor padrão
                }
            });
        });

    }, [fields, form, onSubmit]);

    if (!fields || fields.length === 0) {
        return <div>{t("forms.noFields")}</div>;
    }

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        
        // Trigger validation and submission manually
        form.handleSubmit(
            (data) => {
                if (onSubmit) {
                    onSubmit(data);
                } else {
                    console.warn("No onSubmit function provided");
                }
            },
        )();
    };

    // Separa campos regulares dos attributeGroups
    const regularFields = fields.filter((field) => field.type !== "attributeGroup");
    const attributeGroupFields = fields.filter((field) => field.type === "attributeGroup");

    // Agrupa campos regulares
    const groupedFields = regularFields
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .reduce((groups: Record<string, FieldConfig[]>, field) => {
            const groupName = field.group || "default";
            if (!groups[groupName]) groups[groupName] = [];
            groups[groupName].push(field);
            return groups;
        }, {});

    // Renderiza um campo individual
    const renderField = (fieldConfig: FieldConfig) => (
        <FormField
            key={fieldConfig.name}
            control={form.control}
            name={fieldConfig.name}
            render={({ field }) => (
                <FormItem>
                    <FormLabel>
                        {resolveLabel(fieldConfig)}
                        {fieldConfig.required && <span className="text-red-500">*</span>}
                    </FormLabel>
                    <FormControl>
                        {(() => {
                            switch (fieldConfig.type) {
                                case "text":
                                    return (
                                        <Input
                                            {...field}
                                            value={field.value ?? ""}
                                            disabled={fieldConfig.disabled}
                                        />
                                    );

                                case "number":
                                    return (
                                        <Input
                                            type="number"
                                            {...field}
                                            value={field.value ?? ""}
                                            disabled={fieldConfig.disabled}
                                            onChange={(e) => {
                                                const value = e.target.value;
                                                field.onChange(value === "" ? "" : Number(value));
                                            }}
                                        />
                                    );

                                case "select":
                                    return (
                                        <select
                                            {...field}
                                            value={field.value ?? ""}
                                            disabled={fieldConfig.disabled}
                                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                            <option value="">
                                                {t("forms.selectPlaceholder", {
                                                    label: resolveLabel(fieldConfig),
                                                })}
                                            </option>
                                            {fieldConfig.options?.map((opt: SelectOption) => {
                                                const { value, label } =
                                                    normalizeSelectOption(opt);
                                                return (
                                                    <option key={value} value={value}>
                                                        {label}
                                                    </option>
                                                );
                                            })}
                                        </select>
                                    );
                                
                                default:
                                    return (
                                        <Input
                                            {...field}
                                            value={field.value ?? ""}
                                            disabled={fieldConfig.disabled}
                                        />
                                    );
                            }
                        })()}
                    </FormControl>
                    {fieldConfig.helperKey ? (
                        <p className="text-sm text-muted-foreground">
                            {t(fieldConfig.helperKey, fieldConfig.helperValues)}
                        </p>
                    ) : null}
                    <FormMessage />
                </FormItem>
            )}
        />
    );

    return (
        <Form {...form}>
            <form onSubmit={handleSubmit} className="space-y-8">

                {/* Renderiza grupos de campos regulares */}
                {Object.entries(groupedFields).map(([groupName, groupFields]) => (
                    <div key={groupName} className="space-y-4">
                        <h3 className="text-lg font-semibold capitalize">{groupName}</h3>

                        {Object.entries(
                            groupFields.reduce(
                                (inlineGroups: Record<string, FieldConfig[]>, field) => {
                                    const inline = field.inlineGroup || field.name;
                                    if (!inlineGroups[inline]) inlineGroups[inline] = [];
                                    inlineGroups[inline].push(field);
                                    return inlineGroups;
                                },
                                {}
                            )
                        ).map(([inlineKey, inlineFields]) => (
                            <div
                                key={inlineKey}
                                className={`grid gap-4`}
                                style={{
                                    gridTemplateColumns: `repeat(${Math.min(inlineFields.length, 4)}, 1fr)`
                                }}
                            >
                                {inlineFields.map((fieldConfig) => renderField(fieldConfig))}
                            </div>
                        ))}
                    </div>
                ))}

                {/* Renderiza grupos de atributos */}
                {attributeGroupFields.map((attField) => (
                    <div key={attField.name} className="space-y-4">
                        <h3 className="text-lg font-semibold">{resolveLabel(attField)}</h3>
                        <div className="grid grid-cols-3 gap-4">
                            {attField.attributes?.map((attribute, index) => (
                                <div key={`${attribute.name}-${index}`} className="space-y-2">
                                    {/* Campo hidden para o name do atributo */}
                                    <FormField
                                        control={form.control}
                                        name={`attributes.${index}.name`}
                                        render={({ field }) => (
                                            <input
                                                type="hidden"
                                                {...field}
                                                value={attribute.name}
                                            />
                                        )}
                                    />
                                    
                                    {/* Campo visível para o value do atributo */}
                                    <FormField
                                        control={form.control}
                                        name={`attributes.${index}.value`}
                                        render={({ field }) => (
                                            <FormItem>
                                                <FormLabel>{resolveLabel(attribute)}</FormLabel>
                                                <FormControl>
                                                    <Input
                                                        type="number"
                                                        {...field}
                                                        value={field.value ?? ""}
                                                        onChange={(e) => {
                                                            const value = e.target.value;
                                                            field.onChange(value === "" ? "" : Number(value));
                                                        }}
                                                    />
                                                </FormControl>
                                                <FormMessage />
                                            </FormItem>
                                        )}
                                    />
                                </div>
                            ))}
                        </div>
                    </div>
                ))}

                {!hideSubmit ? (
                    <Button type="submit" className="font-semibold">
                        {t("forms.saveCharacter")}
                    </Button>
                ) : null}
            </form>
        </Form>
    );
}