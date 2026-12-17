const env = import.meta.env || {};

export const CONFIG = {
  stripeLinks: {
    pro: { monthly: env.VITE_STRIPE_PRO_MONTHLY || '', yearly: env.VITE_STRIPE_PRO_YEARLY || '' },
    premium: { monthly: env.VITE_STRIPE_PREMIUM_MONTHLY || '', yearly: env.VITE_STRIPE_PREMIUM_YEARLY || '' },
    entreprise: { monthly: env.VITE_STRIPE_ENTREPRISE_MONTHLY || '', yearly: env.VITE_STRIPE_ENTREPRISE_YEARLY || '' }
  },
  aiEndpoint: env.VITE_AI_ENDPOINT || ''
};
