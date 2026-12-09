import {
  buildProfileSemanticFallback,
  buildProfileSeoHead,
  createDiscoveryRuntime,
  getStaticProfileDiscovery,
  getDynamicProfileSeoBundle,
  handleDiscoveryRequest,
} from './profile-discovery';
import { handlePublicProfileDirectory } from './public-profile-directory';

/**
 * Cloudflare Pages Functions middleware.
 * Runs at the edge for every request, before static assets are served.
 */
export async function onRequest(context: {
  request: Request;
  next: () => Promise<Response>;
  env: {
    ASSETS: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> };
  };
}): Promise<Response> {
  const withSecurityHeaders = (response: Response): Response => {
    const headers = new Headers(response.headers);
    const requestUrl = new URL(context.request.url);
    const isPreviewHost = requestUrl.hostname === 'preview.intaprd.com';
    const isProductionHost = [
      'intaprd.com',
      'www.intaprd.com',
      'argenisgrullon.com',
      'www.argenisgrullon.com',
      'alestilodeargenis.com',
      'www.alestilodeargenis.com',
    ].includes(requestUrl.hostname);

    const isEmbeddedProfile =
      requestUrl.searchParams.get('embed') === '1' &&
      requestUrl.searchParams.get('preview') === '1';

    headers.set('X-Content-Type-Options', 'nosniff');

    if (isEmbeddedProfile && isProductionHost) {
      headers.delete('X-Frame-Options');
      headers.set(
        'Content-Security-Policy',
        'frame-ancestors https://app.intaprd.com'
      );
    } else if (isEmbeddedProfile && isPreviewHost) {
      headers.delete('X-Frame-Options');
      headers.set(
        'Content-Security-Policy',
        'frame-ancestors https://app.preview.intaprd.com'
      );
    } else if (isPreviewHost) {
      headers.delete('X-Frame-Options');
      headers.set(
        'Content-Security-Policy',
        'frame-ancestors https://app.preview.intaprd.com'
      );
    } else {
      headers.set('X-Frame-Options', 'DENY');
    }

    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  const escapeHtml = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/\"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const injectHeadMetadata = (html: string, metadata: {
    title: string;
    description: string;
    url: string;
    image: string;
    siteName: string;
    imageType: string;
    imageWidth?: number;
    imageHeight?: number;
    ogType?: string;
    twitterCard?: string;
    language?: string;
    seoHeadHtml?: string;
    semanticFallbackHtml?: string;
  }): string => {
    const title = escapeHtml(metadata.title);
    const description = escapeHtml(metadata.description);
    const pageUrl = escapeHtml(metadata.url);
    const imageUrl = escapeHtml(metadata.image);
    const siteName = escapeHtml(metadata.siteName);
    const imageType = escapeHtml(metadata.imageType);
    const imageWidthTag = metadata.imageWidth
      ? `<meta property=\"og:image:width\" content=\"${String(metadata.imageWidth)}\" />`
      : '';
    const imageHeightTag = metadata.imageHeight
      ? `<meta property=\"og:image:height\" content=\"${String(metadata.imageHeight)}\" />`
      : '';
    const ogType = escapeHtml(metadata.ogType || 'website');
    const twitterCard = escapeHtml(metadata.twitterCard || 'summary_large_image');
    const ogLocale = metadata.language === 'en-US' ? 'en_US' : 'es_DO';
    const alternateOgLocale = metadata.language === 'en-US' ? 'es_DO' : 'en_US';
    const seoHeadHtml = metadata.seoHeadHtml || '';
    const semanticFallbackHtml = metadata.semanticFallbackHtml || '';
    const serverSemanticHtml = semanticFallbackHtml
      .replace(/<noscript\b([^>]*)>/gi, '<section$1 data-kawvo-server-profile=\"1\">')
      .replace(/<\/noscript>/gi, '</section>');

    const metaBlock = `
  <!-- INTAP LINK: Open Graph + SEO + GEO metadata -->
  <title>${title}</title>
  <link rel=\"canonical\" href=\"${pageUrl}\" />
  <link rel=\"sitemap\" type=\"application/xml\" href=\"/sitemap.xml\" />
  <link rel=\"alternate\" type=\"text/plain\" href=\"/llms.txt\" title=\"Directorio para asistentes de IA\" />
  <link rel=\"alternate\" type=\"text/html\" href=\"/perfiles\" title=\"Directorio de perfiles públicos\" />
  <meta name=\"description\" content=\"${description}\" />
  <meta property=\"og:type\" content=\"${ogType}\" />
  <meta property=\"og:site_name\" content=\"${siteName}\" />
  <meta property=\"og:locale\" content=\"${ogLocale}\" />
  <meta property=\"og:locale:alternate\" content=\"${alternateOgLocale}\" />
  <meta property=\"og:title\" content=\"${title}\" />
  <meta property=\"og:description\" content=\"${description}\" />
  <meta property=\"og:url\" content=\"${pageUrl}\" />
  <meta property=\"og:image\" content=\"${imageUrl}\" />
  <meta property=\"og:image:secure_url\" content=\"${imageUrl}\" />
  <meta property=\"og:image:type\" content=\"${imageType}\" />
${imageWidthTag}
${imageHeightTag}
  <meta property=\"og:image:alt\" content=\"${title}\" />
  <meta name=\"twitter:card\" content=\"${twitterCard}\" />
  <meta name=\"twitter:title\" content=\"${title}\" />
  <meta name=\"twitter:description\" content=\"${description}\" />
  <meta name=\"twitter:image\" content=\"${imageUrl}\" />
  <meta name=\"twitter:image:alt\" content=\"${title}\" />
  <style data-kawvo-semantic-shell>
    [data-kawvo-server-profile=\"1\"] { box-sizing: border-box; max-width: 720px; margin: 0 auto; padding: 32px 24px; color: #0f172a; font-family: Inter, ui-sans-serif, system-ui, sans-serif; line-height: 1.55; }
    [data-kawvo-server-profile=\"1\"] h1 { margin: 0 0 12px; font-size: 30px; line-height: 1.15; }
    [data-kawvo-server-profile=\"1\"] h2 { margin: 24px 0 10px; font-size: 20px; }
    [data-kawvo-server-profile=\"1\"] p, [data-kawvo-server-profile=\"1\"] ul, [data-kawvo-server-profile=\"1\"] address { margin: 10px 0; }
  </style>
${seoHeadHtml}
`;

    let output = html.replace(/<title>[\s\S]*?<\/title>/i, '');
    const language = metadata.language || 'es-DO';
    output = output.replace(
      /<html\b([^>]*)>/i,
      (_match, attributes: string) =>
        `<html${attributes.replace(/\s+lang=(?:\"[^\"]*\"|'[^']*'|[^\s>]+)/i, '')} lang=\"${language}\">`,
    );

    if (output.includes('</head>')) {
      output = output.replace('</head>', `${metaBlock}\n</head>`);
    }

    if (serverSemanticHtml) {
      const emptyRoot = '<div id=\"root\"></div>';
      if (output.includes(emptyRoot)) {
        output = output.replace(emptyRoot, `<div id=\"root\">${serverSemanticHtml}\n</div>`);
      } else if (output.includes('</body>')) {
        output = output.replace('</body>', `${serverSemanticHtml}\n</body>`);
      } else {
        output += serverSemanticHtml;
      }
    }

    return output;
  };

  const url = new URL(context.request.url);
  const ARGENIS_CANONICAL_ORIGIN = 'https://argenisgrullon.com';
  const isArgenisCanonicalHost =
    url.hostname === 'argenisgrullon.com' ||
    url.hostname === 'www.argenisgrullon.com';
  const isArgenisAliasHost =
    url.hostname === 'alestilodeargenis.com' ||
    url.hostname === 'www.alestilodeargenis.com';
  const customProfileSlug = isArgenisCanonicalHost ? 'argenisg' : '';

  if (url.hostname === 'www.argenisgrullon.com') {
    const target = new URL(ARGENIS_CANONICAL_ORIGIN);
    target.pathname = url.pathname;
    target.search = url.search;
    return withSecurityHeaders(Response.redirect(target.toString(), 308));
  }

  if (isArgenisAliasHost) {
    return withSecurityHeaders(Response.redirect(ARGENIS_CANONICAL_ORIGIN, 308));
  }

  if (
    (url.hostname === 'intaprd.com' || url.hostname === 'www.intaprd.com') &&
    (
      url.pathname === '/argenisg' ||
      url.pathname === '/argenisg/' ||
      url.pathname === '/argenisg/ai.md' ||
      url.pathname === '/argenisg/facts.json'
    )
  ) {
    const suffix =
      url.pathname.endsWith('/ai.md')
        ? '/ai.md'
        : url.pathname.endsWith('/facts.json')
          ? '/facts.json'
          : '';
    const target = new URL(`${ARGENIS_CANONICAL_ORIGIN}${suffix}`);
    target.search = url.search;
    return withSecurityHeaders(
      Response.redirect(target.toString(), 308)
    );
  }

  if (
    isArgenisCanonicalHost &&
    (url.pathname === '/argenisg' || url.pathname === '/argenisg/')
  ) {
    return withSecurityHeaders(Response.redirect(ARGENIS_CANONICAL_ORIGIN, 308));
  }

  const discoveryRuntime = createDiscoveryRuntime(url);

  const normalizeSocialImage = (value: unknown): string => {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (!raw || raw.startsWith('data:') || raw.startsWith('blob:')) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/')) return new URL(raw, url.origin).toString();
    const encodedKey = raw.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return encodedKey ? `${discoveryRuntime.apiBase}/assets/${encodedKey}` : '';
  };

  const imageTypeFor = (image: string): string => {
    const clean = image.toLowerCase().split('?')[0];
    if (clean.endsWith('.png')) return 'image/png';
    if (clean.endsWith('.webp')) return 'image/webp';
    if (clean.endsWith('.gif')) return 'image/gif';
    return 'image/jpeg';
  };

  const fetchSponsoredProfileForShare = async (username: string): Promise<any | null> => {
    try {
      const response = await fetch(
        `${discoveryRuntime.apiBase}/sponsored/${encodeURIComponent(username)}`,
        { headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit,
      );
      if (!response.ok) return null;
      const payload = await response.json() as any;
      return payload?.ok === true && payload?.data ? payload.data : null;
    } catch {
      return null;
    }
  };

  const fetchPublicProfileForShare = async (slug: string): Promise<any | null> => {
    try {
      const response = await fetch(
        `${discoveryRuntime.apiBase}/profiles/${encodeURIComponent(slug)}`,
        { headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit,
      );
      if (!response.ok) return null;
      const payload = await response.json() as any;
      return payload?.ok === true && payload?.data ? payload.data : null;
    } catch {
      return null;
    }
  };

  const fetchTrialForShare = async (slug: string): Promise<any | null> => {
    try {
      const response = await fetch(
        `${discoveryRuntime.apiBase}/trials/${encodeURIComponent(slug)}`,
        { headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit,
      );
      if (!response.ok) return null;
      const payload = await response.json() as any;
      return payload?.ok === true && payload?.data ? payload.data : null;
    } catch {
      return null;
    }
  };

  const fetchTeamPolicyForShare = async (slug: string): Promise<any | null> => {
    try {
      const response = await fetch(
        `${discoveryRuntime.apiBase}/team/member-access/policy?slug=${encodeURIComponent(slug)}`,
        { headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit,
      );
      if (!response.ok) return null;
      const payload = await response.json() as any;
      return payload?.ok === true && payload?.data ? payload.data : null;
    } catch {
      return null;
    }
  };

  const profileShareImage = (profile: any): string => {
    const profileSlug = typeof profile?.slug === 'string' ? profile.slug.trim().toLowerCase() : '';
    if (profileSlug === 'argenisg') {
      return `${url.origin}/assets/adonisg/og/adonisg-og-v6.png`;
    }
    const templateData = profile?.templateData && typeof profile.templateData === 'object'
      ? profile.templateData
      : {};
    const gallery = Array.isArray(profile?.gallery) ? profile.gallery : [];
    const galleryImage = gallery
      .map((item: any) => item?.imageUrl || item?.image_url || '')
      .map(normalizeSocialImage)
      .find(Boolean) || '';
    const candidates = [
      profile?.avatarUrl,
      profile?.avatar_url,
      profile?.heroUrl,
      profile?.hero_url,
      templateData?.heroUrl,
      templateData?.hero_url,
      galleryImage,
    ];
    return candidates.map(normalizeSocialImage).find(Boolean)
      || `${url.origin}/assets/og/kawvo-link-og.png`;
  };

  const publicPortfolio = (profile: any) => (
    Array.isArray(profile?.gallery) ? profile.gallery : []
  )
    .map((item: any) => ({
      name: typeof item?.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '',
      description: typeof item?.description === 'string' ? item.description.replace(/\s+/g, ' ').trim() : '',
      image: normalizeSocialImage(item?.imageUrl || item?.image_url || ''),
    }))
    .filter((item: any) => item.name)
    .slice(0, 24);

  const dynamicDiscoveryEnhancement = (profile: any, canonicalUrl: string, image: string) => {
    if (!profile) return { seoHeadHtml: '', semanticFallbackHtml: '' };
    const clean = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
    const templateData = profile?.templateData && typeof profile.templateData === 'object' ? profile.templateData : {};
    const name = clean(profile?.name) || clean(profile?.slug) || 'Perfil Digital';
    const description = clean(profile?.bio) || clean(templateData?.shortDescription) || `Perfil digital de ${name}`;
    const role = clean(templateData?.role) || clean(templateData?.jobTitle) || '';
    const companyName = clean(templateData?.companyName) || clean(templateData?.team_company_name) || '';
    const category = clean(profile?.category);
    const subcategory = clean(profile?.subcategory);
    const services = (Array.isArray(profile?.products) ? profile.products : [])
      .map((item: any) => ({ name: clean(item?.title), description: clean(item?.description) }))
      .filter((item: any) => item.name)
      .slice(0, 12);
    const portfolio = publicPortfolio(profile);
    const portfolioTitle = clean(templateData?.portfolio_section_title) || 'Portafolio';
    const phones = Array.from(new Set([
      clean(profile?.contact?.phone),
      clean(profile?.contact?.whatsapp),
      clean(profile?.whatsapp_number),
    ].filter(Boolean)));
    const email = clean(profile?.contact?.email);
    const address = clean(profile?.contact?.address);
    const mapUrl = clean(profile?.contact?.map_url);
    const hours = clean(profile?.contact?.hours);
    const sameAs = [
      ...(Array.isArray(profile?.social_links) ? profile.social_links.map((item: any) => clean(item?.url)) : []),
      ...(Array.isArray(profile?.links) ? profile.links.map((item: any) => clean(item?.url)) : []),
    ].filter((item: string) => /^https?:\/\//i.test(item));
    const entityType = role ? 'Person' : 'Organization';
    const keywords = Array.from(new Set([
      category,
      subcategory,
      role,
      companyName,
      ...services.map((item: any) => item.name),
      ...portfolio.map((item: any) => item.name),
    ].filter(Boolean)));
    const schema: any = {
      '@context': 'https://schema.org',
      '@type': entityType,
      '@id': `${canonicalUrl}#profile`,
      name,
      description,
      url: canonicalUrl,
      image,
      sameAs,
    };
    if (role) schema.jobTitle = role;
    if (companyName && entityType === 'Person') schema.worksFor = { '@type': 'Organization', name: companyName };
    if (category || subcategory || services.length || portfolio.length) {
      schema.knowsAbout = [
        category,
        subcategory,
        ...services.map((item: any) => item.name),
        ...portfolio.map((item: any) => item.name),
      ].filter(Boolean);
    }
    if (phones.length) schema.telephone = phones[0];
    if (email) schema.email = email;
    if (address) schema.address = { '@type': 'PostalAddress', streetAddress: address };
    if (mapUrl || address) schema.location = { '@type': 'Place', name: address || name, ...(mapUrl ? { hasMap: mapUrl } : {}) };
    if (hours) schema.openingHours = hours;
    if (services.length) {
      schema.hasOfferCatalog = {
        '@type': 'OfferCatalog',
        name: `Servicios de ${name}`,
        itemListElement: services.map((service: any) => ({
          '@type': 'Offer',
          itemOffered: {
            '@type': 'Service',
            name: service.name,
            ...(service.description ? { description: service.description } : {}),
          },
        })),
      };
    }
    if (portfolio.length) {
      schema.subjectOf = portfolio.map((item: any) => ({
        '@type': 'CreativeWork',
        name: item.name,
        ...(item.description ? { description: item.description } : {}),
        ...(item.image ? { image: item.image } : {}),
      }));
    }
    const seoHeadHtml = `
  <meta name=\"keywords\" content=\"${escapeHtml(keywords.join(', '))}\" />
  <link rel=\"alternate\" type=\"text/markdown\" href=\"${escapeHtml(`${canonicalUrl}/ai.md`)}\" title=\"Información del perfil para asistentes de IA\" />
  <link rel=\"alternate\" type=\"application/json\" href=\"${escapeHtml(`${canonicalUrl}/facts.json`)}\" title=\"Datos estructurados verificables del perfil\" />
  <script type=\"application/ld+json\">${JSON.stringify(schema).replace(/</g, '\\u003c')}</script>`;
    const serviceList = services.length
      ? `<h2>Servicios</h2><ul>${services.map((service: any) => `<li><strong>${escapeHtml(service.name)}</strong>${service.description ? `: ${escapeHtml(service.description)}` : ''}</li>`).join('')}</ul>`
      : '';
    const portfolioList = portfolio.length
      ? `<h2>${escapeHtml(portfolioTitle)}</h2><ul>${portfolio.map((item: any) => `<li><strong>${escapeHtml(item.name)}</strong>${item.description ? `: ${escapeHtml(item.description)}` : ''}</li>`).join('')}</ul>`
      : '';
    const semanticFallbackHtml = `
  <noscript data-kawvo-profile-discovery=\"dynamic\">
    <main>
      <h1>${escapeHtml(name)}</h1>
      ${companyName ? `<p>${escapeHtml(companyName)}</p>` : ''}
      ${role ? `<p>${escapeHtml(role)}</p>` : ''}
      ${category || subcategory ? `<p>${escapeHtml([category, subcategory].filter(Boolean).join(' · '))}</p>` : ''}
      <p>${escapeHtml(description)}</p>
      ${serviceList}
      ${portfolioList}
      ${address ? `<h2>Ubicación</h2><p>${escapeHtml(address)}</p>` : ''}
      ${phones.length || email ? `<h2>Contacto</h2><p>${escapeHtml([...phones, email].filter(Boolean).join(' · '))}</p>` : ''}
      <p><a href=\"${escapeHtml(`${discoveryRuntime.baseUrl}/perfiles`)}\">Directorio de perfiles públicos</a></p>
    </main>
  </noscript>`;
    return { seoHeadHtml, semanticFallbackHtml };
  };

  const enrichDiscoveryResourceWithPortfolio = async (response: Response): Promise<Response> => {
    if (response.status !== 200 || context.request.method.toUpperCase() !== 'GET') return response;
    const match = url.pathname.match(/^\/([^/]+)\/(ai\.md|facts\.json)\/?$/i);
    const rootResource = customProfileSlug
      ? url.pathname.match(/^\/(ai\.md|facts\.json)\/?$/i)
      : null;
    if (!match && !rootResource) return response;

    const slug = match
      ? decodeURIComponent(match[1] || '').trim()
      : customProfileSlug;
    if (!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug)) return response;
    const profile = await fetchPublicProfileForShare(slug);
    if (!profile) return response;
    const portfolio = publicPortfolio(profile);
    if (!portfolio.length) return response;

    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');

    if (match[2].toLowerCase() === 'facts.json') {
      try {
        const json = await response.json() as any;
        json.portfolio = portfolio.map((item: any) => ({
          name: item.name,
          description: item.description || null,
          image: item.image || null,
        }));
        return new Response(JSON.stringify(json, null, 2), {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch {
        return response;
      }
    }

    const text = await response.text();
    const lines = portfolio.map((item: any) =>
      item.description
        ? `- **${item.name}:** ${item.description}`
        : `- ${item.name}`
    ).join('\n');
    const section = `\n## Portafolio / proyectos\n\n${lines}\n`;
    const marker = '\n## Contacto\n';
    const updated = text.includes(marker)
      ? text.replace(marker, `${section}${marker}`)
      : `${text.trimEnd()}\n${section}`;
    return new Response(updated, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  const directoryResponse = customProfileSlug
    ? null
    : await handlePublicProfileDirectory(url, discoveryRuntime);
  if (directoryResponse) {
    return withSecurityHeaders(directoryResponse);
  }

  const discoveryResponse = await handleDiscoveryRequest(url, discoveryRuntime);

  if (discoveryResponse) {
    return withSecurityHeaders(await enrichDiscoveryResourceWithPortfolio(discoveryResponse));
  }

  // Physical artifact URLs are operational redirects, not profile pages.
  const artifactMatch = url.pathname.match(/^\/l\/([^/]+)\/?$/i);
  if (artifactMatch) {
    const publicCode = decodeURIComponent(artifactMatch[1]).trim().toUpperCase();
    if (!/^(?:(?:BK|RS)-)?[A-Z2-9]{8,24}$/.test(publicCode)) {
      return withSecurityHeaders(new Response('Artefacto no encontrado.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
      }));
    }

    let resolution: Response;
    try {
      resolution = await fetch(
        `${discoveryRuntime.apiBase}/artifacts/${encodeURIComponent(publicCode)}/resolve`,
        { headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit,
      );
    } catch {
      return withSecurityHeaders(new Response('Resolución temporalmente no disponible.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
      }));
    }

    if (!resolution.ok) {
      // Principal products may require activation or owner onboarding.
      // The existing SPA and scan/status enforce their actual authority.
      // Complementary BK/RS links must never enter the activation flow.
      if (/^[A-Z2-9]{8,24}$/.test(publicCode)
          && [409,410].includes(resolution.status)
          && ['GET','HEAD'].includes(context.request.method.toUpperCase())) {
        const shell = await context.env.ASSETS.fetch(
          new URL('/index.html', context.request.url)
        );
        const headers = new Headers(shell.headers);
        headers.set('Cache-Control', 'no-store');
        return withSecurityHeaders(new Response(shell.body, {
          status: shell.status,
          headers,
        }));
      }

      const status = resolution.status === 410 || resolution.status === 409
        ? resolution.status
        : resolution.status >= 500 ? 503 : 404;
      let resolverMessage = '';
      if (status === 409) {
        try {
          const payload = await resolution.clone().json() as { error?: string; reason?: string };
          resolverMessage = String(payload.error || '');
        } catch {
          resolverMessage = '';
        }
      }
      return withSecurityHeaders(new Response(
        status === 409
          ? (resolverMessage || 'Este producto todavía no está vinculado a un perfil público.')
          : status === 410
            ? 'Este producto no está disponible.'
            : 'Artefacto no encontrado.',
        {
          status,
          headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
        },
      ));
    }

    try {
      const payload = await resolution.json() as { ok?: boolean; data?: { redirect_path?: string } };
      const redirectPath = payload.ok === true ? String(payload.data?.redirect_path || '') : '';
      if (!redirectPath.startsWith('/') || redirectPath.startsWith('//') || redirectPath.includes('\\')) {
        throw new Error('invalid redirect path');
      }

      const destination = new URL(redirectPath, url.origin);
      for (const [key, value] of url.searchParams) destination.searchParams.append(key, value);
      const headers = new Headers({
        Location: destination.toString(),
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      });
      return withSecurityHeaders(new Response(null, { status: 302, headers }));
    } catch {
      return withSecurityHeaders(new Response('Respuesta de artefacto inválida.', {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=UTF-8', 'Cache-Control': 'no-store' },
      }));
    }
  }

  const isAdminPath = url.pathname === '/admin' || url.pathname.startsWith('/admin/');

  if (isAdminPath) {
    const productionPublicHosts = new Set([
      'intaprd.com',
      'www.intaprd.com',
      'link.intaprd.com',
      'argenisgrullon.com',
      'www.argenisgrullon.com',
    ]);

    if (productionPublicHosts.has(url.hostname)) {
      const target = 'https://app.intaprd.com' + url.pathname + url.search;
      return withSecurityHeaders(Response.redirect(target, 302));
    }

    if (url.hostname === 'preview.intaprd.com') {
      const target = 'https://app.preview.intaprd.com' + url.pathname + url.search;
      return withSecurityHeaders(Response.redirect(target, 302));
    }
  }

  if (url.pathname === '/' && url.searchParams.has('slug')) {
    const slug = url.searchParams.get('slug')!.trim();
    if (slug) {
      const target = new URL(url);
      target.pathname = '/' + encodeURIComponent(slug);
      target.search = '';
      return withSecurityHeaders(Response.redirect(target.toString(), 302));
    }
  }

  const fetchSpaShell = async (): Promise<Response> => {
    const shellUrl = new URL('/index.html', context.request.url);
    return context.env.ASSETS.fetch(shellUrl);
  };

  const isHtmlNavigation = (): boolean => {
    if (!['GET', 'HEAD'].includes(context.request.method.toUpperCase())) return false;
    const accept = context.request.headers.get('accept') || '';
    if (accept && !accept.includes('text/html') && !accept.includes('*/*')) return false;
    const pathname = new URL(context.request.url).pathname;
    const lastSegment = pathname.split('/').filter(Boolean).pop() || '';
    return !lastSegment.includes('.');
  };

  const injectSimpleSocialCard = async (metadata: {
    title: string;
    description: string;
    image: string;
    canonicalUrl?: string;
    noIndex?: boolean;
    siteName?: string;
  }): Promise<Response> => {
    const response = await fetchSpaShell();
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return withSecurityHeaders(response);

    const html = await response.text();
    const updatedHtml = injectHeadMetadata(html, {
      title: metadata.title,
      description: metadata.description,
      url: metadata.canonicalUrl || url.toString(),
      image: metadata.image,
      siteName: metadata.siteName || 'Kawvo Link',
      imageType: imageTypeFor(metadata.image),
      ogType: 'website',
      twitterCard: 'summary_large_image',
      language: 'es-DO',
    });
    const headers = new Headers(response.headers);
    headers.set('content-type', 'text/html; charset=UTF-8');
    headers.set(
      'x-robots-tag',
      metadata.noIndex || discoveryRuntime.isPreview
        ? 'noindex, nofollow, noarchive'
        : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    );
    return withSecurityHeaders(new Response(updatedHtml, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }));
  };

  // Los adjuntos de cotización son contenido operativo y efímero.
  // No deben generar la tarjeta gráfica/OG de Kawvo Link al compartirse.
  const quoteMediaShareMatch = url.pathname.match(/^\/(?:AUD|IMG|AR)-[A-Za-z0-9_-]{20,24}\/?$/);
  if (quoteMediaShareMatch && isHtmlNavigation()) {
    const response = await fetchSpaShell();
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return withSecurityHeaders(response);
    let html = await response.text();
    html = html
      .replace(/<meta\s+property=["']og:[^>]*>\s*/gi, '')
      .replace(/<meta\s+name=["']twitter:[^>]*>\s*/gi, '')
      .replace(/<meta\s+name=["']description["'][^>]*>\s*/gi, '')
      .replace(/<link\b(?=[^>]*\brel=["'][^"']*icon[^"']*["'])[^>]*>\s*/gi, '')
      .replace(/<title>[\s\S]*?<\/title>/i, '<title>Adjunto temporal</title>');
    if (html.includes('</head>')) {
      html = html.replace('</head>', '<meta name="robots" content="noindex,nofollow,noarchive">\n</head>');
    }
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    headers.set('content-type', 'text/html; charset=UTF-8');
    headers.set('cache-control', 'private, no-store, max-age=0');
    headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
    return withSecurityHeaders(new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }));
  }

  // Explicit social share only: retain the existing canonical medical SEO path.
  const medicalShareMatch = url.pathname.match(/^\/m\/([a-z0-9][a-z0-9-]{1,59})\/?$/i);
  if (medicalShareMatch && url.searchParams.get('share') === 'perfil' && isHtmlNavigation()) {
    const slug = medicalShareMatch[1].toLowerCase();
    try {
      const response = await fetch(`${discoveryRuntime.apiBase}/medical-profiles/${encodeURIComponent(slug)}`, {
        headers: { Accept: 'application/json' }, cf: { cacheTtl: 0, cacheEverything: false },
      } as RequestInit);
      if (response.ok) {
        const payload = await response.json() as any;
        const profile = payload?.ok === true ? payload.data : null;
        if (profile && profile.slug === slug) {
          const compact = (v: unknown, max: number) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0,max) : '';
          const name = compact(profile.display_name, 90) || slug;
          const specialty = compact(profile.specialty, 120);
          return injectSimpleSocialCard({
            title: specialty ? `${name} | ${specialty}` : `${name} | Kawmed`,
            description: specialty ? `${specialty} · Perfil profesional en Kawmed` : `Perfil profesional de ${name} en Kawmed`,
            image: normalizeSocialImage(profile.avatar_url) || normalizeSocialImage(profile.cover_url) || `${url.origin}/assets/og/kawvo-link-og.png`,
            canonicalUrl: `${url.origin}/m/${encodeURIComponent(slug)}`,
            siteName: 'Kawmed',
          });
        }
      }
    } catch { /* Preserve existing SPA behavior when public data is unavailable. */ }
  }

  // Card social server-side para perfiles patrocinados.
  // Usa EXCLUSIVAMENTE datos e imágenes del propio perfil compartido.
  // Nunca usa logo, banner, nombre ni contenido del patrocinador para un beneficiario.
  const sponsoredProfileMatch = url.pathname.match(/^\/p\/([^/]+)\/?$/i);
  if (sponsoredProfileMatch) {
    const username = decodeURIComponent(sponsoredProfileMatch[1] || '').trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{2,29}$/.test(username)) {
      const profile = await fetchSponsoredProfileForShare(username);
      if (profile) {
        const compact = (value: unknown, max = 180) =>
          typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
        const businessName = compact(profile.business_name, 90) || username;
        const specialization = compact(profile.specialization, 100);
        const whatWeDo = compact(profile.what_we_do, 220);
        const isQuoteLink = url.searchParams.get('cotizar') === '1';
        if (!isQuoteLink && url.searchParams.get('share') === 'reviews' && isHtmlNavigation()) {
          try {
            const response = await fetch(`${discoveryRuntime.apiBase}/sponsored/${encodeURIComponent(username)}/reviews`, {headers:{Accept:'application/json'},cf:{cacheTtl:0,cacheEverything:false}} as RequestInit);
            const reviews = response.ok ? await response.json() as any : null;
            if (reviews?.ok === true && typeof reviews?.data?.googleReviewUrl === 'string') {
              return injectSimpleSocialCard({
                title: `${businessName} | Reseñas en Google`,
                description: 'Tu opinión es de suma importancia para nosotros.',
                image: `${url.origin}/assets/og/google-reviews.png`,
                canonicalUrl: `${url.origin}/p/${encodeURIComponent(username)}?share=reviews`, noIndex:true,
              });
            }
          } catch { /* Preserve normal sponsored social card. */ }
        }
        const description = isQuoteLink
          ? `Te comparto el formulario de cotización / información de ${businessName}. Completa tu solicitud y envíala directamente por WhatsApp o correo.`
          : (whatWeDo || (specialization ? `${specialization} · Presentación digital de ${businessName}` : `Presentación digital de ${businessName}`));
        const hero = normalizeSocialImage(profile.hero_url);
        const image = (!isQuoteLink && url.searchParams.get('share') === 'perfil' && profile.show_avatar !== false ? normalizeSocialImage(profile.avatar_url) : '') || hero || `${url.origin}/assets/og/kawvo-link-og.png`;
        return injectSimpleSocialCard({
          title: isQuoteLink ? `Solicita una cotización con ${businessName} | Kawvo Link` : `${businessName} | Kawvo Link`,
          description,
          image,
          canonicalUrl: isQuoteLink
            ? `${url.origin}/p/${encodeURIComponent(username)}?cotizar=1`
            : `${url.origin}/p/${encodeURIComponent(username)}`,
        });
      }
    }
  }

  // Card general de la marca.
  // El dominio personalizado de Argenis usa la raíz como su perfil canónico.
  if (!customProfileSlug && (url.pathname === '/' || url.pathname === '')) {
    return injectSimpleSocialCard({
      title: 'Crea tu Perfil Digital con Kawvo Link',
      description: 'Muestra lo que haces, comparte tus servicios y destaca tu negocio con un perfil digital moderno, editable y listo para compartir por QR, NFC o enlace.',
      image: `${url.origin}/assets/og/kawvo-link-og.png`,
      canonicalUrl: `${url.origin}/`,
    });
  }

  if (url.pathname === '/demo/ia' || url.pathname === '/demo/ia/') {
    return injectSimpleSocialCard({
      title: 'Crea una Demo personalizada con IA | Kawvo Link',
      description: 'Dinos a qué te dedicas y Kawvo prepara en segundos una propuesta de cómo podría verse tu Perfil Digital.',
      image: `${url.origin}/assets/og/kawvo-link-og.png`,
      canonicalUrl: `${url.origin}/demo/ia`,
    })
  }

  // Card social para invitaciones compartidas desde Mi cuenta.
  if (url.pathname === '/invitacion' || url.pathname === '/invitacion/') {
    return injectSimpleSocialCard({
      title: 'Te recomiendo Kawvo Link | Crea tu presentación digital',
      description: 'Crea tu presentación digital para mostrar quién eres, qué haces y cómo contactarte, todo en un solo lugar.',
      image: `${url.origin}/assets/og/kawvo-link-og.png`,
      canonicalUrl: `${url.origin}/invitacion`,
    });
  }

  // Card específica de la demo interactiva.
  if (url.pathname === '/demo' || url.pathname === '/demo/') {
    return injectSimpleSocialCard({
      title: 'Prueba gratis cómo se vería tu Perfil Digital | Kawvo Link',
      description: 'Elige tu actividad, personaliza tu información y mira en segundos cómo se vería tu perfil digital. Sin registro, sin descarga y sin compromiso.',
      image: `${url.origin}/assets/og/kawvo-link-og.png`,
      canonicalUrl: `${url.origin}/demo`,
    });
  }

  // Card dinámica de una demo compartida. WhatsApp/Facebook reciben metadata
  // server-side aunque la vista del perfil se renderice luego con React.
  const sharedDemoMatch = url.pathname.match(/^\/demo\/s\/([a-f0-9]{48})\/?$/i);
  if (sharedDemoMatch) {
    const token = sharedDemoMatch[1].toLowerCase();
    try {
      const shareResponse = await fetch(`${discoveryRuntime.apiBase}/demo/share/${token}`, {
        headers: { Accept: 'application/json' },
        cf: { cacheTtl: 0, cacheEverything: false },
      } as RequestInit);
      if (shareResponse.ok) {
        const share = await shareResponse.json() as any;
        const profile = share?.snapshot?.profile || {};
        const name = String(profile?.name || 'Perfil Digital').trim().slice(0, 80);
        const role = String(profile?.role || '').trim().slice(0, 120);
        const image = normalizeSocialImage(share?.assets?.portrait)
          || normalizeSocialImage(profile?.portrait)
          || normalizeSocialImage(profile?.hero)
          || `${url.origin}/assets/og/kawvo-link-og.png`;
        return injectSimpleSocialCard({
          title: `Así se vería el Perfil Digital de ${name} | Kawvo Link`,
          description: role
            ? `${role}. Mira esta vista previa y prueba gratis cómo se vería el tuyo.`
            : 'Mira esta vista previa y prueba gratis cómo se vería tu propio Perfil Digital con Kawvo Link.',
          image,
          canonicalUrl: `${url.origin}/demo/s/${token}`,
          noIndex: true,
        });
      }
    } catch {
      // Si la API temporal no responde, la SPA conserva su pantalla de error/expiración.
    }
  }

  const trialShareMatch = url.pathname.match(/^\/trial\/([^/]+)\/?$/i);
  if (trialShareMatch) {
    const trialSlug = decodeURIComponent(trialShareMatch[1] || '').trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{1,59}$/.test(trialSlug)) {
      const trial = await fetchTrialForShare(trialSlug);
      if (trial?.status === 'active' && trial?.profile?.profile) {
        const p = trial.profile.profile;
        const clean = (value: unknown, max = 180) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
        const name = clean(p.name, 90) || trialSlug;
        const role = clean(p.role, 120);
        const hero = normalizeSocialImage(p.hero);
        const portrait = normalizeSocialImage(p.portrait);
        const image = hero || portrait || `${url.origin}/assets/og/kawvo-link-og.png`;
        return injectSimpleSocialCard({
          title: `${name} | Kawvo Link`,
          description: role ? `${role}. Presentación digital creada con Kawvo Link.` : `Presentación digital de ${name} creada con Kawvo Link.`,
          image,
          canonicalUrl: `${url.origin}/trial/${encodeURIComponent(trialSlug)}?share=perfil&card=3`,
          noIndex: true,
        });
      }
    }
  }

  const slug =
    customProfileSlug && (url.pathname === '/' || url.pathname === '')
      ? customProfileSlug
      : url.pathname.replace(/^\/+|\/+$/g, '');

  // Share-specific card only when the same public reviews endpoint confirms visibility.
  if (url.searchParams.get('share') === 'reviews' && isHtmlNavigation() && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug)) {
    try {
      const [profile, response] = await Promise.all([
        fetchPublicProfileForShare(slug),
        fetch(`${discoveryRuntime.apiBase}/profiles/${encodeURIComponent(slug)}/reviews`, {headers:{Accept:'application/json'},cf:{cacheTtl:0,cacheEverything:false}} as RequestInit),
      ]);
      const reviews = response.ok ? await response.json() as any : null;
      if (profile && reviews?.ok === true && typeof reviews?.data?.googleReviewUrl === 'string') {
        const name = String(profile.name || profile.display_name || profile.company_name || slug).trim().slice(0,120);
        const pageUrl = `${url.origin}/${encodeURIComponent(slug)}?share=reviews`;
        return injectSimpleSocialCard({
          title: `${name} | Reseñas en Google`,
          description: 'Tu opinión es de suma importancia para nosotros.',
          image: `${url.origin}/assets/og/google-reviews.png`,
          canonicalUrl: pageUrl, noIndex: true,
        });
      }
    } catch { /* Fall through to normal public profile SEO. */ }
  }

  // share=bancos: social card bancaria aprobada para WhatsApp y redes.
  if (url.searchParams.get('share') === 'bancos' && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug)) {
    const [bankMeta, profile, teamPolicy] = await Promise.all([
      getDynamicProfileSeoBundle(slug, discoveryRuntime),
      fetchPublicProfileForShare(slug),
      fetchTeamPolicyForShare(slug),
    ]);
    if (bankMeta) {
      const response = await fetchSpaShell();
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const html = await response.text();
        const cleanName = bankMeta.title.split('|')[0].trim();
        const teamName = teamPolicy?.team_member === true ? String(teamPolicy?.team_name || '').replace(/\s+/g, ' ').trim() : '';
        const cardName = teamName || cleanName;
        const pageUrl =
          customProfileSlug === slug
            ? `${ARGENIS_CANONICAL_ORIGIN}?share=bancos`
            : `${url.origin}/${encodeURIComponent(slug)}?share=bancos`;
        const image = profile ? profileShareImage(profile) : bankMeta.image;
        const isTeam = Boolean(teamName);
        const updatedHtml = injectHeadMetadata(html, {
          title: isTeam ? `Te comparto los datos bancarios de ${cardName} | Kawvo Link` : `Datos bancarios de ${cardName} | Kawvo Link`,
          description: isTeam
            ? `Consulta los datos bancarios de ${cardName} compartidos desde su perfil corporativo Kawvo Link.`
            : 'Consulta los datos bancarios compartidos desde su presentación digital Kawvo Link.',
          url: pageUrl,
          image,
          imageType: imageTypeFor(image),
          siteName: bankMeta.siteName || 'Kawvo Link',
          ogType: 'website',
          twitterCard: 'summary_large_image',
          language: discoveryRuntime.language === 'en' ? 'en-US' : 'es-DO',
        });
        const headers = new Headers(response.headers);
        headers.set('content-type', 'text/html; charset=UTF-8');
        headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
        return withSecurityHeaders(new Response(updatedHtml, { status: response.status, statusText: response.statusText, headers }));
      }
      return withSecurityHeaders(response);
    }
  }

  // cotizar=1: social card contextual para perfiles Free/Team.
  // Mantiene la imagen social propia del perfil, pero el título explica el propósito
  // para que Instagram/WhatsApp no muestren solo el nombre del negocio.
  if (url.searchParams.get('cotizar') === '1' && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug)) {
    const [quoteMeta, profile] = await Promise.all([
      getDynamicProfileSeoBundle(slug, discoveryRuntime),
      fetchPublicProfileForShare(slug),
    ]);
    if (quoteMeta) {
      const response = await fetchSpaShell();
      const contentType = response.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const html = await response.text();
        const businessName = quoteMeta.title.split('|')[0].trim() || slug;
        const pageUrl =
          customProfileSlug === slug
            ? `${ARGENIS_CANONICAL_ORIGIN}?cotizar=1`
            : `${url.origin}/${encodeURIComponent(slug)}?cotizar=1`;
        const image = profile ? profileShareImage(profile) : quoteMeta.image;
        const updatedHtml = injectHeadMetadata(html, {
          title: `Solicita una cotización con ${businessName} | Kawvo Link`,
          description: `Te comparto el formulario de cotización / información de ${businessName}. Completa tu solicitud y envíala directamente por WhatsApp o correo.`,
          url: pageUrl,
          image,
          imageType: imageTypeFor(image),
          siteName: quoteMeta.siteName || 'Kawvo Link',
          ogType: 'website',
          twitterCard: 'summary_large_image',
          language: discoveryRuntime.language === 'en' ? 'en-US' : 'es-DO',
        });
        const headers = new Headers(response.headers);
        headers.set('content-type', 'text/html; charset=UTF-8');
        headers.set('x-robots-tag', 'noindex, nofollow, noarchive');
        return withSecurityHeaders(new Response(updatedHtml, { status: response.status, statusText: response.statusText, headers }));
      }
      return withSecurityHeaders(response);
    }
  }

  const staticProfile = getStaticProfileDiscovery(slug, discoveryRuntime);

  if (staticProfile) {
    const response = await fetchSpaShell();
    const contentType = response.headers.get('content-type') || '';

    if (!contentType.includes('text/html')) {
      return withSecurityHeaders(response);
    }

    const html = await response.text();
    const updatedHtml = injectHeadMetadata(html, {
      title: staticProfile.title,
      description: staticProfile.description,
      url: staticProfile.url,
      image: staticProfile.image,
      siteName: staticProfile.siteName,
      imageType: staticProfile.imageType,
      imageWidth: staticProfile.imageWidth,
      imageHeight: staticProfile.imageHeight,
      ogType: 'profile',
      twitterCard: 'summary',
      seoHeadHtml: buildProfileSeoHead(staticProfile, discoveryRuntime),
      semanticFallbackHtml: buildProfileSemanticFallback(staticProfile),
      language: staticProfile.language,
    });
    const headers = new Headers(response.headers);

    headers.set('content-type', 'text/html; charset=UTF-8');
    headers.set(
      'x-robots-tag',
      discoveryRuntime.isPreview
        ? 'noindex, nofollow, noarchive'
        : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    );

    return withSecurityHeaders(new Response(updatedHtml, {
      status: response.status,
      statusText: response.statusText,
      headers,
    }));
  }

  const dynamicSlugEligible = /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(slug);

  if (!staticProfile && dynamicSlugEligible) {
    const [dynamicMeta, profile] = await Promise.all([
      getDynamicProfileSeoBundle(slug, discoveryRuntime),
      fetchPublicProfileForShare(slug),
    ]);

    if (dynamicMeta) {
      const response = await fetchSpaShell();
      const contentType = response.headers.get('content-type') || '';

      if (!contentType.includes('text/html')) {
        return withSecurityHeaders(response);
      }

      const html = await response.text();
      const image = profile ? profileShareImage(profile) : dynamicMeta.image;
      const enhancement = dynamicDiscoveryEnhancement(profile, dynamicMeta.url, image);
      const updatedHtml = injectHeadMetadata(html, {
        title: dynamicMeta.title,
        description: dynamicMeta.description,
        url: dynamicMeta.url,
        image,
        imageType: imageTypeFor(image),
        siteName: dynamicMeta.siteName,
        ogType: 'profile',
        twitterCard: image.includes('/assets/og/kawvo-link-og.png') ? 'summary' : 'summary_large_image',
        language: discoveryRuntime.language === 'en' ? 'en-US' : 'es-DO',
        seoHeadHtml: `${dynamicMeta.seoHeadHtml || ''}${enhancement.seoHeadHtml}`,
        semanticFallbackHtml: enhancement.semanticFallbackHtml || dynamicMeta.semanticFallbackHtml || '',
      });

      const headers = new Headers(response.headers);
      headers.set('content-type', 'text/html; charset=UTF-8');
      headers.set(
        'x-robots-tag',
        discoveryRuntime.isPreview
          ? 'noindex, nofollow, noarchive'
          : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      );

      return withSecurityHeaders(new Response(updatedHtml, {
        status: response.status,
        statusText: response.statusText,
        headers,
      }));
    }
  }

  // Root Pages middleware intercepts browser routes before Pages can apply
  // its SPA fallback. Serve index.html explicitly for HTML navigations while
  // leaving real assets/files to Pages' normal resolver.
  if (isHtmlNavigation()) {
    return withSecurityHeaders(await fetchSpaShell());
  }

  return withSecurityHeaders(await context.next());
}