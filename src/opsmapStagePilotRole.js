const pilotEnvironments=new WeakSet();
export const isStagePilotEnvironment=env=>pilotEnvironments.has(env);
export function registerStagePilotEnvironment(env){pilotEnvironments.add(env);}

export function createStagePilotFreshonSession(env, loginOverHttp) {
  if (!isStagePilotEnvironment(env)) return null;
  const previous=String(env.FRESHON_COOKIE || '').trim();
  const canLogin=Boolean(env.FRESHON_ID && env.FRESHON_PASSWORD);
  let attempted=false;
  async function authenticate(signal, renew) {
    if (!canLogin) throw Error('OPSMAP_STAGE_PILOT_FRESHON_AUTH_REQUIRED');
    if (attempted) throw Error('OPSMAP_STAGE_PILOT_FRESHON_AUTH_ALREADY_ATTEMPTED');
    attempted=true;
    const login=loginOverHttp ?? (await import('./scraper/freshonHttpSession.js')).loginFreshonOverHttp;
    const session=await login({origin:'https://mis.freshon.co.kr',userId:env.FRESHON_ID,password:env.FRESHON_PASSWORD,signal});
    const cookie=String(session?.cookie || '').trim();
    if (!cookie || renew && cookie===previous) throw Error('OPSMAP_STAGE_PILOT_FRESHON_AUTH_UNCONFIRMED');
    return {cookie};
  }
  return {
    renew:({signal}={})=>authenticate(signal,true),
    async open({signal}={}) {
      if (canLogin) return authenticate(signal,false);
      if (!previous) throw Error('OPSMAP_STAGE_PILOT_FRESHON_AUTH_REQUIRED');
      return {cookie:previous};
    }
  };
}
