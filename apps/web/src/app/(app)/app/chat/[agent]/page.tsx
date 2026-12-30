import { redirect } from 'next/navigation';
import { AgentChat } from '@/components/agent-chat';
import { ChatAgentSwitcher } from '@/components/chat-agent-switcher';
import { agentNameSchema, type AgentName } from '@asf/schemas/agents';
import {
  isDeprecatedChatAgent,
  resolveWebChatAgent,
  type WebLiveAgent,
} from '@/lib/web-agents';

export default async function ChatPage({ params }: { params: Promise<{ agent: string }> }) {
  const { agent } = await params;
  const parsed = agentNameSchema.safeParse(agent);
  const slug: AgentName = parsed.success ? parsed.data : 'tutor';

  if (isDeprecatedChatAgent(slug)) {
    redirect('/app/chat/tutor');
  }

  const activeAgent: WebLiveAgent = resolveWebChatAgent(slug);

  return (
    // Fills the window between the menu and, on phones, the bottom bar.
    <div className="-my-4 flex h-[calc(100dvh-10.5rem-var(--way-back))] min-h-[26rem] flex-col gap-4 md:h-[calc(100dvh-6rem-var(--way-back))] lg:-my-6 lg:h-[calc(100dvh-7rem-var(--way-back))]">
      <ChatAgentSwitcher activeAgent={activeAgent} />
      <AgentChat agent={activeAgent} />
    </div>
  );
}
