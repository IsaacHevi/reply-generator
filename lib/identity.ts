export const IDENTITY = {
  handle: "Isaac_Dev0",
  brandHandle: "usetranspose",
  product: "Transpose",
  productOneLiner: "Turn Boring LinkedIn and Reddit Posts into Viral Tweets.",
  niche: "indie hacking, micro-SaaS, solo devs shipping their own products",
  audiencePain: [
    "building is easy, marketing is hard",
    "getting the first paying customer",
    "distribution channels that actually work",
    "pricing and churn",
    "hitting MRR milestones",
    "growing on X in this niche",
  ],
};

/** The handle used for all `from:` / `to:` cross-checks. Env wins so the deploy can differ. */
export const X_HANDLE = process.env.X_HANDLE || IDENTITY.handle;
