import { AgentsShowcase } from "@/components/marketing/agents-showcase";
import { BeforeAfter } from "@/components/marketing/before-after";
import { BotsVsHumans } from "@/components/marketing/bots-vs-humans";
import { DashboardTour } from "@/components/marketing/dashboard-tour";
import { Faq } from "@/components/marketing/faq";
import { displaySerif } from "@/components/marketing/fonts";
import { Hero } from "@/components/marketing/hero";
import { LoopDemo } from "@/components/marketing/loop-demo";
import { MarketingEffects } from "@/components/marketing/marketing-effects";
import { Pricing } from "@/components/marketing/pricing";
import { SiteFooter } from "@/components/marketing/site-footer";
import { StackMarquee } from "@/components/marketing/stack-marquee";

// Spec section 24. Every section is server rendered and complete on its own; MarketingEffects adds the
// scroll effects after the page is idle, and only when the visitor has not asked for reduced motion.
export default function Landing() {
  return (
    <div data-marketing className={`${displaySerif.variable} overflow-x-clip text-[16px]`}>
      <main>
        <Hero />
        <BotsVsHumans />
        <LoopDemo />
        <AgentsShowcase />
        <BeforeAfter />
        <StackMarquee />
        <DashboardTour />
        <Pricing />
        <Faq />
      </main>
      <SiteFooter />
      <MarketingEffects />
    </div>
  );
}
