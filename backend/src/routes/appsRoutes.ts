import { Router } from 'express';
import { getApps, getAppDestinations, connectApp, disconnectApp, oauthStart, oauthCallback } from '../controllers/appsController';
import { authenticate, requireLiveAccount } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { appDestinationsSchema, connectAppSchema, disconnectAppSchema, oauthCallbackSchema, oauthStartSchema } from '../validators/appsValidators';

const router = Router();

// Public: the OAuth provider redirects the browser here. Identity comes from the signed state.
router.get('/:appId/oauth/callback', validate(oauthCallbackSchema), oauthCallback);

router.use(authenticate);

router.get('/:appId/oauth/start', requireLiveAccount, validate(oauthStartSchema), oauthStart);

router.get('/', getApps);
router.get('/:appId/destinations', requireLiveAccount, validate(appDestinationsSchema), getAppDestinations);
router.post('/:appId/connect', requireLiveAccount, validate(connectAppSchema), connectApp);
router.post('/:appId/disconnect', requireLiveAccount, validate(disconnectAppSchema), disconnectApp);

export default router;
