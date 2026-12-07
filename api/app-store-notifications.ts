import { VerificationException, VerificationStatus } from '@apple/app-store-server-library';
import { processAppleNotification } from '../server/estimateAppleBilling';
import { BillingError } from '../server/estimateBilling';
import { ListingFetchError, readLimitedText } from '../server/listingMetadata';

async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  try {
    const body: unknown = JSON.parse(await readLimitedText(request, 131072));
    if (!body || typeof body !== 'object' || !('signedPayload' in body) || typeof body.signedPayload !== 'string') {
      return new Response(null, { status: 400 });
    }
    await processAppleNotification(body.signedPayload);
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof ListingFetchError) return new Response(null, { status: 400 });
    if (error instanceof VerificationException && error.status !== VerificationStatus.RETRYABLE_VERIFICATION_FAILURE) {
      return new Response(null, { status: 400 });
    }
    if (error instanceof BillingError && [403, 409].includes(error.status)) return new Response(null, { status: 204 });
    return new Response(null, { status: 503 });
  }
}

export default { fetch: handler };
