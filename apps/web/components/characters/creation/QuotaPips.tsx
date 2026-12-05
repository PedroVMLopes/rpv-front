import { cn } from "@/lib/utils";

type QuotaPipsProps = {
    selected: number;
    quota: number;
    label: string;
};

export function QuotaPips({ selected, quota, label }: QuotaPipsProps) {
    const filled = Math.min(Math.max(selected, 0), quota);

    return (
        <span className="inline-flex items-center gap-1" aria-label={label}>
            {Array.from({ length: quota }, (_, index) => (
                <span
                    key={index}
                    aria-hidden
                    className={cn(
                        "size-2 shrink-0 rounded-full border",
                        index < filled
                            ? "border-primary bg-primary"
                            : "border-muted-foreground/40"
                    )}
                />
            ))}
            <span className="sr-only">{label}</span>
        </span>
    );
}
