import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PageWrap } from "@/components/custom/design/HeroWash";
import { TemplateGrid } from "@/components/custom/marketplace/TemplateGrid";
import { AgentAvatar } from "@/components/custom/workspace/AgentAvatar";
import { FEATURED_TEMPLATE, TEMPLATES, getTemplate } from "@/lib/templates";

/**
 * Templates (design/reference/16-marketplace.html, at its old address): agents to start
 * from. "Use template" opens Create agent filled in from one. Only templates that work
 * with what Omnix has today (lib/templates.ts); publishing your own is not built, so the
 * page is called Templates rather than Marketplace.
 */
export default function TemplatesPage() {
  const featured = getTemplate(FEATURED_TEMPLATE.key);

  return (
    <PageWrap width="wide">
      <div className="flex flex-col gap-1">
        <h1 className="font-display text-h1 font-semibold tracking-[-0.015em]">Templates</h1>
        <p className="text-muted-foreground">Start from an agent that already works, then make it yours.</p>
      </div>

      <section className="relative flex flex-col items-stretch gap-8 overflow-hidden rounded-2xl bg-accent p-8 md:flex-row md:items-center">
        <div className="relative flex flex-1 flex-col gap-3">
          <Badge variant="run" className="self-start bg-card">
            Featured
          </Badge>
          <h2 className="font-display text-[32px] leading-9 font-semibold tracking-[-0.02em]">
            {FEATURED_TEMPLATE.title}
          </h2>
          <p className="max-w-[460px] text-body-l text-muted-foreground">{FEATURED_TEMPLATE.pitch}</p>
          <div className="flex gap-2">
            <Link href={`/workspace/create-agent?template=${FEATURED_TEMPLATE.key}`} className={buttonVariants()}>
              Use template
            </Link>
          </div>
        </div>
        {featured && (
          <span className="relative hidden size-40 shrink-0 md:block">
            <AgentAvatar seed={featured.avatarSeed} name="" />
          </span>
        )}
      </section>

      <TemplateGrid templates={TEMPLATES} />
    </PageWrap>
  );
}
