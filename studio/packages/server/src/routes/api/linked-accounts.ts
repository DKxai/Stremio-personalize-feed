import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {models, type Model} from '../stremio/models.js';
import {testAccount,aiStatus} from '../stremio/translation.js';
import {
  APIError,
  constants,
  createLogger,
  LinkedAccountService,
  listPlatforms,
  UserRepository,
} from '@aiostreams/core';
import {requireAdmin} from '../../middlewares/auth.js';
import { createResponse } from '../../utils/responses.js';
import { resolveConfigCredentials } from '../../utils/basic-auth.js';

const router: Router = Router();
const logger = createLogger('server');

const ManifestUrls = z.array(z.url()).min(1).max(8);

const LinkSchema = z.object({
  platform: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
  manifestUrls: ManifestUrls,
  label: z.string().max(64).optional(),
});

const UpdateSchema = z.object({
  label: z.string().max(64).optional(),
  autoPush: z.boolean().optional(),
  manifestUrls: ManifestUrls.optional(),
});

const ProbeSchema = z.object({
  platform: z.string().min(1),
  instanceUrl: z.string().max(2048).optional(),
});

/**
 * Every route is scoped to a configuration the caller can already open, so a
 * linked account is never reachable by anyone who could not read the config
 * it belongs to.
 */
async function authenticate(req: Request, res: Response): Promise<string> {
  const creds = await resolveConfigCredentials(req, res, {
    allowEncrypted: false,
  });
  if (!creds) {
    throw new APIError(
      constants.ErrorCode.MISSING_REQUIRED_FIELDS,
      undefined,
      'Authorization header (Basic) is required'
    );
  }
  const uuid = req.uuid || creds.uuid;
  await UserRepository.verifyUser(uuid, creds.password);
  return uuid;
}

function handle(
  fn: (req: Request, uuid: string) => Promise<unknown>
): (req: Request, res: Response, next: NextFunction) => Promise<void> {
  return async (req, res, next) => {
    try {
      const uuid = await authenticate(req, res);
      const data = await fn(req, uuid);
      res.status(200).json(createResponse({ success: true, data }));
    } catch (error) {
      if (error instanceof APIError) {
        next(error);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`Linked account request failed: ${message}`);
      next(
        new APIError(
          constants.ErrorCode.INTERNAL_SERVER_ERROR,
          undefined,
          message
        )
      );
    }
  };
}

function id(req: Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new APIError(
      constants.ErrorCode.MISSING_REQUIRED_FIELDS,
      undefined,
      result.error.issues.map((issue) => issue.message).join('; ')
    );
  }
  return result.data;
}

router.get(
  '/platforms',
  handle(async () => listPlatforms())
);

router.get(
  '/',
  handle(async (_req, uuid) => LinkedAccountService.list(uuid))
);

router.post(
  '/probe',
  handle(async (req) => {
    const { platform, instanceUrl } = parse(ProbeSchema, req.body);
    return LinkedAccountService.probe(platform, { instanceUrl });
  })
);

router.post(
  '/',
  handle(async (req, uuid) => {
    const body = parse(LinkSchema, req.body);
    return LinkedAccountService.link(
      uuid,
      body.platform,
      body.input,
      body.manifestUrls,
      body.label
    );
  })
);

router.patch(
  '/:id',
  handle(async (req, uuid) =>
    LinkedAccountService.update(uuid, id(req), parse(UpdateSchema, req.body))
  )
);

router.delete(
  '/:id',
  handle(async (req, uuid) => {
    await LinkedAccountService.unlink(uuid, id(req));
    return { unlinked: true };
  })
);

router.post(
  '/:id/progressive',
  handle(async (req, uuid) => {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    return LinkedAccountService.push(uuid, id(req), false, enabled);
  })
);

router.post(
  '/:id/push',
  handle(async (req, uuid) => LinkedAccountService.push(uuid, id(req)))
);

router.post(
  '/push',
  handle(async (_req, uuid) => LinkedAccountService.pushAll(uuid))
);

router.post('/translation',requireAdmin, (req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  next();
},handle(async(req,uuid)=>{
  const locals=req.app.locals;
  if(!locals.personalOrigin || req.get('origin')!==locals.personalOrigin || !locals.hasPersonal?.(uuid))
    throw new APIError(constants.ErrorCode.FORBIDDEN,403,'Owner only');
  const parsed=z.object({
    action:z.enum(['read','test','enable','remove','disable']),
    model:z.enum(Object.keys(models) as [Model,...Model[]]).optional(),
    key:z.string().trim().min(4).max(1024).regex(/^[!-~]+$/).optional(),
    region:z.string().trim().max(50).regex(/^[a-zA-Z0-9-]*$/).optional(),
  }).strict().safeParse(req.body);
  if(!parsed.success) throw new APIError(constants.ErrorCode.BAD_REQUEST,400,'Kiểm tra model, khóa và vùng dịch vụ.');
  const input=parsed.data;
  let test;
  if (input.action==='test') {
    const account=locals.translationAccount(uuid);
    if(!account) throw new APIError(constants.ErrorCode.BAD_REQUEST,400,'Chưa có khóa.');
    test=await testAccount(account);
  } else if(input.action==='disable') {
    await locals.selectPersonal(uuid,undefined,false);
  } else if(input.action!=='read') {
    if (!input.model) throw new APIError(constants.ErrorCode.BAD_REQUEST,400,'Chưa chọn model.');
    try { await locals.configureAI(uuid,input); }
    catch { throw new APIError(constants.ErrorCode.BAD_REQUEST,400,'Không lưu được. Kiểm tra khóa và hồ sơ đang dùng.'); }
  }
  return {...locals.aiSettings(uuid),status:aiStatus(uuid),test};
}));

router.post('/personal',requireAdmin,handle(async(req,uuid)=>{
  const {personalOrigin,selectPersonal}=req.app.locals;
  if(!personalOrigin||req.get('origin')!==personalOrigin||!selectPersonal)
    throw new APIError(constants.ErrorCode.FORBIDDEN,403,'Studio owner required');
  const {enabled,translate,initialise}=parse(z.object({
    enabled:z.boolean().optional(),translate:z.boolean().optional(),initialise:z.boolean().optional()
  }),req.body);
  const auto=initialise===true && enabled===undefined && translate===undefined &&
    await UserRepository.getUserCount()===1;
  const state=await selectPersonal(uuid,enabled,translate,auto);
  if(!state.enabled)return {...state,catalogs:[]};
  const manifest=await req.app.locals.personalManifest();
  return {...state,catalogs:manifest.catalogs.map((c:{type:string;id:string;name:string})=>({
    type:c.type,id:c.id,name:c.name
  }))};
}));

router.post('/sync',handle(async (_req,uuid)=>LinkedAccountService.pushAll(uuid,true)));
router.post('/:id/feed',requireAdmin,handle(async(req,uuid)=>{
  const {personalFeedToken,personalManifest,personalOrigin}=req.app.locals;
  if(!personalOrigin||req.get('origin')!==personalOrigin||!personalFeedToken||!personalManifest)
    throw new APIError(constants.ErrorCode.FORBIDDEN,403,'Studio owner required');
  return LinkedAccountService.refreshFeed(uuid,id(req),personalFeedToken,await personalManifest());
}));

export default router;
