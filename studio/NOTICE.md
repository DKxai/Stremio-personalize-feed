# Personal Hub Studio

Modified on 2026-12-12 for [DKxai/Stremio-personalize-feed](https://github.com/DKxai/Stremio-personalize-feed).

The combined Studio service is distributed under the [GNU Affero General Public License version 3](LICENSE). The configurator includes a Source link. Keep it pointed at the corresponding source for the deployed version, including any local modifications. Existing upstream copyright and license notices apply.

| Component | Source revision | License |
| --- | --- | --- |
| Studio core, UI, web player, frontend, server, resources and build patches | [Viren070/AIOStreams 2.39.0](https://github.com/Viren070/AIOStreams/tree/3c17e08fb8c8d28d17bb68ec544897b9c072c5e7) | [AGPL-3.0-only](LICENSE) |
| Native engine | [AIOStreams/engine 1.2.9](https://github.com/AIOStreams/engine/tree/4126a65218f93a3f14f1ae82c03d8b4cc9d14eb0) | [AGPL-3.0-only](https://github.com/DKxai/Stremio-personalize-feed/blob/457c21370d37580955a2d6e8435d16afcfb8669c/studio/native/engine/LICENSE) |
| HTTP helper | [AIOStreams/impersonate 0.1.2](https://github.com/AIOStreams/impersonate/tree/8e444db38f32f0c98fd1fb87819576a01065bfc8) | [MIT](https://github.com/DKxai/Stremio-personalize-feed/blob/457c21370d37580955a2d6e8435d16afcfb8669c/studio/native/http/LICENSE) |

This is a self-hosted fork. Changes include a shared HTTP listener and shutdown lifecycle, a same-origin administrator session for the personal feed, revised navigation, onboarding, branding, local assets, configuration linking, recommendations, sports and performance views. Build scripts generate player status clips locally. See [installation and source build instructions](../docs/STUDIO.md). Other applications and hosted services operated by the upstream projects are separate.
