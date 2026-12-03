import { IconGitPullRequest, IconRelationManyToMany, IconStack2 } from "@tabler/icons-react";
import { Container } from "../container";
import { Heading } from "../heading";
import { Subheading } from "../subheading";
import { Card, CardContent, CardSkeleton, CardTitle } from "./card";

const capabilities = [
  { title: "Explore environments", description: "Start with an app and see what’s deployed in each environment.", tone: "environment", Icon: IconStack2 },
  { title: "Trace dependencies", description: "Follow the connections between an environment, its storage, and its infrastructure.", tone: "database", Icon: IconRelationManyToMany },
  { title: "Review a draft", description: "Sketch changes in a shared draft before updating a live environment.", tone: "deployment", Icon: IconGitPullRequest },
];

export function Features({ audience }: { audience?: string }) {
  return (
    <section id="capabilities" aria-labelledby="features-title" className="scroll-mt-6 py-12 md:py-20">
      <Container>
        <div id="audience" className="flex scroll-mt-6 flex-col items-start justify-between gap-4 lg:flex-row lg:items-end lg:gap-10">
          <div>
            {audience && <p className="mb-3 font-mono text-xs tracking-widest text-primary uppercase">Who it’s for</p>}
            <div id="features-title"><Heading className="text-3xl md:text-4xl lg:text-5xl">From deployed apps to your next change</Heading></div>
          </div>
          {audience && <Subheading className="max-w-md lg:pb-1">{audience}</Subheading>}
        </div>
        <div className="mt-8 grid gap-4 sm:grid-cols-3 md:mt-10">
          {capabilities.map(({ title, description, tone, Icon }) => (
            <Card key={title} className={"capability-card tone-" + tone}>
              <CardSkeleton><span aria-hidden="true" className="graph-icon"><Icon size={26} stroke={1.6} /></span></CardSkeleton>
              <CardContent>
                <CardTitle>{title}</CardTitle>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </Container>
    </section>
  );
}
