/**
 * @jest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { NextIntlClientProvider } from "next-intl";
import { CatalogSelectionPage } from "../components/characters/creation/CatalogSelectionPage";
import enMessages from "../messages/en.json";

function CatalogHarness({
    defaultValues = {},
}: {
    defaultValues?: Record<string, unknown>;
}) {
    const form = useForm({ defaultValues });

    return (
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <CatalogSelectionPage
                formField="race"
                form={form}
                contentLocale="en"
                system="dnd"
            />
            <output data-testid="race-value">{String(form.watch("race"))}</output>
        </NextIntlClientProvider>
    );
}

function card(slug: string) {
    return screen.getByTestId(`catalog-card-${slug}`);
}

function selectButton(slug: string) {
    return within(card(slug)).getAllByRole("button")[0]!;
}

describe("CatalogSelectionPage", () => {
    it("shows placeholder when nothing is selected", () => {
        render(<CatalogHarness />);

        expect(screen.getByTestId("catalog-detail-placeholder")).toHaveTextContent(
            /Select a race to see/i
        );
    });

    it("selects on card click without opening the modal", async () => {
        const user = userEvent.setup();
        render(<CatalogHarness />);

        await user.click(selectButton("dwarf"));

        expect(screen.getByTestId("race-value")).toHaveTextContent("dwarf");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(card("dwarf").className).toMatch(/border-primary/);
        expect(screen.getByTestId("catalog-detail-panel")).toBeInTheDocument();
        expect(screen.getByTestId("catalog-selection-strip")).toHaveTextContent(
            "Dwarf"
        );
    });

    it("opens details from the expand control without changing the selection", async () => {
        const user = userEvent.setup();
        render(<CatalogHarness defaultValues={{ race: "elf" }} />);

        await user.click(screen.getByTestId("catalog-expand-dwarf"));

        const dialog = await screen.findByRole("dialog");
        expect(dialog).toBeInTheDocument();
        expect(screen.getByTestId("race-value")).toHaveTextContent("elf");

        await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByTestId("race-value")).toHaveTextContent("elf");
        expect(card("elf").className).toMatch(/border-primary/);
    });

    it("applies selection from Choose inside the detail modal", async () => {
        const user = userEvent.setup();
        render(<CatalogHarness />);

        await user.click(screen.getByTestId("catalog-expand-dwarf"));

        const dialog = await screen.findByRole("dialog");
        await user.click(within(dialog).getByRole("button", { name: "Choose" }));

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(screen.getByTestId("race-value")).toHaveTextContent("dwarf");
        expect(card("dwarf").className).toMatch(/border-primary/);
        const panel = screen.getByTestId("catalog-detail-panel");
        expect(within(panel).getByText("Proficiencies")).toBeInTheDocument();
        expect(within(panel).getByText("Speed: 25 ft")).toBeInTheDocument();
        expect(within(panel).getByText("Darkvision: 60 ft")).toBeInTheDocument();
    });

    it("opens modal with grouped weapons, languages, and resources", async () => {
        const user = userEvent.setup();
        render(<CatalogHarness />);

        await user.click(screen.getByTestId("catalog-expand-dwarf"));

        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("Weapons")).toBeInTheDocument();
        expect(within(dialog).getByText("Languages")).toBeInTheDocument();
        expect(within(dialog).getByText("Resources")).toBeInTheDocument();
        expect(within(dialog).getByText("Speed: 25 ft")).toBeInTheDocument();
        expect(within(dialog).getByText("Darkvision: 60 ft")).toBeInTheDocument();
        expect(within(dialog).getByText("Common")).toBeInTheDocument();
        expect(within(dialog).getByText("Dwarvish")).toBeInTheDocument();
        expect(
            within(dialog).getAllByText(
                "Dwarf Traits Your dwarf character has an assortment of inborn abilities, part and parcel of dwarven nature."
            ).length
        ).toBeGreaterThan(0);
        expect(
            within(dialog).getByText("Your Constitution score increases by 2.")
        ).toBeInTheDocument();
        expect(within(dialog).queryByText(/\*\*_/)).not.toBeInTheDocument();
        expect(within(dialog).queryByText(/## /)).not.toBeInTheDocument();
    });

    it("uses responsive grid classes", () => {
        render(<CatalogHarness />);

        const grid = card("dwarf").parentElement;

        expect(grid?.className).toMatch(/md:grid/);
    });

    it("lists subraces on the compact race card", () => {
        render(<CatalogHarness />);

        expect(card("dwarf")).toHaveTextContent(/Hill Dwarf/);
        expect(card("elf")).toHaveTextContent(/High Elf/);
    });

    it("lists subclasses on the compact class card", () => {
        function ClassHarness() {
            const form = useForm({ defaultValues: {} });

            return (
                <NextIntlClientProvider locale="en" messages={enMessages}>
                    <CatalogSelectionPage
                        formField="characterClass"
                        form={form}
                        contentLocale="en"
                        system="dnd"
                    />
                </NextIntlClientProvider>
            );
        }

        render(<ClassHarness />);

        expect(card("fighter")).toHaveTextContent(/Champion/);
        expect(card("fighter")).toHaveTextContent(/d10/);
    });

    it("changes race on card click when grant picks exist", async () => {
        const user = userEvent.setup();
        render(
            <CatalogHarness
                defaultValues={{
                    race: "dwarf",
                    characterClass: "fighter",
                    subclass: "fighter-champion",
                    choices: {
                        grantPicks: {
                            "class:fighter:base:skill_proficiency:0:0": "athletics",
                        },
                    },
                }}
            />
        );

        await user.click(selectButton("elf"));

        expect(screen.getByTestId("race-value")).toHaveTextContent("elf");
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        expect(card("elf").className).toMatch(/border-primary/);
    });
});
