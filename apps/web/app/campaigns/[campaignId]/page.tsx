import CampaignTable from "@/components/campaigns/CampaignTable";

export default async function CampaignPage({
    params,
}: {
    params: Promise<{ campaignId: string }>;
}) {
    const { campaignId } = await params;
    return <CampaignTable campaignId={campaignId} />;
}
