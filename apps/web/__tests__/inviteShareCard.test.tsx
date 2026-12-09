/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import InviteShareCard from "../components/campaigns/InviteShareCard";
import enMessages from "../messages/en.json";

jest.mock("qrcode", () => ({
    __esModule: true,
    default: {
        toDataURL: jest.fn(async () => "data:image/png;base64,qr"),
    },
}));

function renderCard(props: {
    code?: string | null;
    busy?: boolean;
    onRegenerate?: () => void;
} = {}) {
    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <InviteShareCard
                code={props.code === undefined ? "ABC123" : props.code}
                busy={props.busy ?? false}
                onRegenerate={props.onRegenerate ?? jest.fn()}
                origin="https://rpv.test"
            />
        </NextIntlClientProvider>
    );
}

describe("InviteShareCard", () => {
    beforeEach(() => {
        Object.assign(navigator, {
            clipboard: { writeText: jest.fn(async () => undefined) },
        });
    });

    it("shows code, join URL, QR, and copy actions when a code is present", async () => {
        renderCard();
        expect(screen.getByText("ABC123")).toBeInTheDocument();
        expect(
            screen.getByText("https://rpv.test/join/ABC123")
        ).toBeInTheDocument();
        await waitFor(() => {
            expect(screen.getByAltText(/QR code/i)).toHaveAttribute(
                "src",
                "data:image/png;base64,qr"
            );
        });
        expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    });

    it("explains regenerate when this device has no code", async () => {
        const onRegenerate = jest.fn();
        renderCard({ code: null, onRegenerate });
        expect(
            screen.getByText(/does not have the active code/i)
        ).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "New code" }));
        expect(onRegenerate).toHaveBeenCalled();
    });

    it("copies the join link to the clipboard", async () => {
        renderCard();
        await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
        expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
            "https://rpv.test/join/ABC123"
        );
    });
});
