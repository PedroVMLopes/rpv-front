export function stripMarkdown(value: string): string {
    return value
        .replace(/^#+\s*/gm, "")
        .replace(/\*\*_/g, "")
        .replace(/_\*\*/g, "")
        .replace(/\*\*/g, "")
        .replace(/_/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

export function stripLeadingLabel(value: string, label: string): string {
    const plain = stripMarkdown(value);
    const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    return plain.replace(new RegExp(`^${escapedLabel}\\.?\\s*`, "i"), "").trim();
}

export function truncateSummary(value: string, maxLength = 160): string {
    const plain = stripMarkdown(value);

    if (plain.length <= maxLength) {
        return plain;
    }

    return `${plain.slice(0, maxLength - 1).trimEnd()}…`;
}

export type DescriptionBlock = {
    kind: "heading" | "paragraph";
    text: string;
};

/**
 * Splits catalog markdown into headings and paragraphs so the UI can keep the
 * source structure instead of collapsing everything into one line.
 */
export function splitDescriptionBlocks(value: string): DescriptionBlock[] {
    const blocks: DescriptionBlock[] = [];
    let paragraph: string[] = [];

    function flushParagraph() {
        const text = stripMarkdown(paragraph.join(" "));
        paragraph = [];

        if (text) {
            blocks.push({ kind: "paragraph", text });
        }
    }

    for (const line of value.split(/\r?\n/)) {
        if (/^#+\s*\S/.test(line)) {
            flushParagraph();
            const text = stripMarkdown(line);

            if (text) {
                blocks.push({ kind: "heading", text });
            }

            continue;
        }

        if (line.trim() === "") {
            flushParagraph();
            continue;
        }

        paragraph.push(line);
    }

    flushParagraph();

    return blocks;
}
