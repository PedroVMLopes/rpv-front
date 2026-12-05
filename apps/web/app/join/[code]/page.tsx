import JoinCampaign from "@/components/campaigns/JoinCampaign";

export default async function JoinPage({
    params,
}: {
    params: Promise<{ code: string }>;
}) {
    const { code } = await params;
    return <JoinCampaign code={code} />;
}
