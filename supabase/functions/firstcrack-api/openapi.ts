/**
 * OpenAPI 3.1 document served at `GET /v1/openapi.json`. Hand-written; edit with `routes.ts`.
 * A TS module rather than a .yaml/.json file: `supabase functions deploy --use-api` cannot ship static files,
 * and every boot import here is plain TypeScript. `openapi.test.ts` checks it against the router.
 */
export const OPENAPI_SPEC = {
    openapi: '3.1.0',
    info: {
        title: 'First Crack API',
        version: '1.0.0',
        description:
            'Read-only REST API for First Crack roastery data. Every request is GET with a Bearer API key from Account > API keys. Responses are JSON with Cache-Control: no-store.',
    },
    servers: [
        {
            url: 'https://api.firstcrackiscoming.com',
        },
    ],
    security: [
        {
            apiKey: [],
        },
    ],
    paths: {
        '/v1/me': {
            get: {
                operationId: 'getMe',
                summary: 'Check the key and see its workspace',
                tags: ['Account'],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Me',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/beans': {
            get: {
                operationId: 'listBeans',
                summary: 'List green beans',
                tags: ['Beans'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/BeanPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/beans/{id}': {
            get: {
                operationId: 'getBean',
                summary: 'Get a green bean',
                tags: ['Beans'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Bean',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/blends': {
            get: {
                operationId: 'listBlends',
                summary: 'List blends',
                tags: ['Beans'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/BlendPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/blends/{id}': {
            get: {
                operationId: 'getBlend',
                summary: 'Get a blend',
                tags: ['Beans'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Blend',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/roasts': {
            get: {
                operationId: 'listRoasts',
                summary: 'List roasts',
                tags: ['Roasts'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                    {
                        name: 'roasted_from',
                        in: 'query',
                        description: 'Roast date start (inclusive, Korea time, Asia/Seoul)',
                        schema: {
                            type: 'string',
                            format: 'date',
                        },
                    },
                    {
                        name: 'roasted_to',
                        in: 'query',
                        description: 'Roast date end (inclusive, Korea time, Asia/Seoul)',
                        schema: {
                            type: 'string',
                            format: 'date',
                        },
                    },
                    {
                        name: 'bean_id',
                        in: 'query',
                        schema: {
                            type: 'string',
                            format: 'uuid',
                        },
                    },
                    {
                        name: 'profile_id',
                        in: 'query',
                        schema: {
                            type: 'string',
                            format: 'uuid',
                        },
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/RoastPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/roasts/{id}': {
            get: {
                operationId: 'getRoast',
                summary: 'Get a roast',
                tags: ['Roasts'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Roast',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/roasts/{id}/curves': {
            get: {
                operationId: 'getRoastCurves',
                summary: 'Get BT and ET curves of a roast',
                tags: ['Roasts'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Curves',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        description: 'not_found or curve_not_found',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Error',
                                },
                            },
                        },
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '422': {
                        description: 'curve_too_large',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Error',
                                },
                            },
                        },
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/profiles': {
            get: {
                operationId: 'listProfiles',
                summary: 'List roast profiles',
                tags: ['Profiles'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/ProfilePage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/profiles/{id}': {
            get: {
                operationId: 'getProfile',
                summary: 'Get a roast profile',
                tags: ['Profiles'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Profile',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/cuppings': {
            get: {
                operationId: 'listCuppings',
                summary: 'List cupping sessions',
                tags: ['Cuppings'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/CuppingPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/cuppings/{id}': {
            get: {
                operationId: 'getCupping',
                summary: 'Get a cupping session',
                tags: ['Cuppings'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Cupping',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/plans': {
            get: {
                operationId: 'getPlans',
                summary: 'Get planned batches by date',
                tags: ['Plans'],
                parameters: [
                    {
                        name: 'from',
                        in: 'query',
                        required: true,
                        schema: {
                            type: 'string',
                            format: 'date',
                        },
                    },
                    {
                        name: 'to',
                        in: 'query',
                        required: true,
                        description: 'At most 92 days after from',
                        schema: {
                            type: 'string',
                            format: 'date',
                        },
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Plans',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/products': {
            get: {
                operationId: 'listProducts',
                summary: 'List products',
                tags: ['Inventory'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/ProductPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/products/{id}': {
            get: {
                operationId: 'getProduct',
                summary: 'Get a product',
                tags: ['Inventory'],
                parameters: [
                    {
                        $ref: '#/components/parameters/id',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/Product',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '404': {
                        $ref: '#/components/responses/NotFound',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/stock/green': {
            get: {
                operationId: 'getGreenStock',
                summary: 'On-hand green coffee per bean (grams)',
                tags: ['Inventory'],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/GreenStockPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/stock/roasted': {
            get: {
                operationId: 'getRoastedStock',
                summary: 'On-hand roasted coffee per bean or blend (grams)',
                tags: ['Inventory'],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/RoastedStockPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/stock/products': {
            get: {
                operationId: 'getProductStock',
                summary: 'On-hand finished goods per product (units)',
                tags: ['Inventory'],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/ProductStockPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/orders': {
            get: {
                operationId: 'listOrders',
                summary: 'List sales channel orders',
                tags: ['Inventory'],
                parameters: [
                    {
                        $ref: '#/components/parameters/updated_since',
                    },
                    {
                        $ref: '#/components/parameters/limit',
                    },
                    {
                        $ref: '#/components/parameters/cursor',
                    },
                ],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    $ref: '#/components/schemas/OrderPage',
                                },
                            },
                        },
                    },
                    '400': {
                        $ref: '#/components/responses/InvalidRequest',
                    },
                    '401': {
                        $ref: '#/components/responses/InvalidKey',
                    },
                    '403': {
                        $ref: '#/components/responses/Forbidden',
                    },
                    '405': {
                        $ref: '#/components/responses/MethodNotAllowed',
                    },
                    '429': {
                        $ref: '#/components/responses/RateLimited',
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
            },
        },
        '/v1/openapi.json': {
            get: {
                operationId: 'getOpenApi',
                summary: 'This OpenAPI document',
                tags: ['Meta'],
                responses: {
                    '200': {
                        description: 'OK',
                        content: {
                            'application/json': {
                                schema: {
                                    type: 'object',
                                },
                            },
                        },
                    },
                    '503': {
                        $ref: '#/components/responses/Unavailable',
                    },
                },
                security: [],
            },
        },
    },
    components: {
        securitySchemes: {
            apiKey: {
                type: 'http',
                scheme: 'bearer',
                description: 'fcsk_live_ followed by 43 base64url characters',
            },
        },
        parameters: {
            id: {
                name: 'id',
                in: 'path',
                required: true,
                schema: {
                    type: 'string',
                    format: 'uuid',
                },
            },
            limit: {
                name: 'limit',
                in: 'query',
                schema: {
                    type: 'integer',
                    minimum: 1,
                    maximum: 100,
                    default: 50,
                },
            },
            cursor: {
                name: 'cursor',
                in: 'query',
                description: 'next_cursor from the previous response',
                schema: {
                    type: 'string',
                },
            },
            updated_since: {
                name: 'updated_since',
                in: 'query',
                description: 'Only rows with updated_at at or after this time. ISO 8601 with a time zone.',
                schema: {
                    type: 'string',
                    format: 'date-time',
                },
            },
        },
        responses: {
            InvalidRequest: {
                description: 'invalid_request: unknown parameter, malformed value or cursor',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
            InvalidKey: {
                description: 'invalid_key: missing, malformed, or deleted key',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
            Forbidden: {
                description: 'insufficient_plan or browser_not_allowed',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
            NotFound: {
                description: 'not_found',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
            MethodNotAllowed: {
                description: 'method_not_allowed: only GET is supported',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
            RateLimited: {
                description: 'rate_limited: 60 requests per minute per key',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
                headers: {
                    'Retry-After': {
                        description: 'Seconds to wait',
                        schema: {
                            type: 'integer',
                            minimum: 1,
                            maximum: 60,
                        },
                    },
                },
            },
            Unavailable: {
                description: 'unavailable: temporary server problem, retry with backoff',
                content: {
                    'application/json': {
                        schema: {
                            $ref: '#/components/schemas/Error',
                        },
                    },
                },
            },
        },
        schemas: {
            Error: {
                type: 'object',
                required: ['error'],
                properties: {
                    error: {
                        type: 'object',
                        required: ['code', 'message'],
                        properties: {
                            code: {
                                type: 'string',
                                enum: [
                                    'invalid_request',
                                    'invalid_key',
                                    'browser_not_allowed',
                                    'insufficient_plan',
                                    'not_found',
                                    'curve_not_found',
                                    'method_not_allowed',
                                    'curve_too_large',
                                    'rate_limited',
                                    'unavailable',
                                ],
                            },
                            message: {
                                type: 'string',
                            },
                        },
                    },
                },
            },
            Me: {
                type: 'object',
                required: ['workspace', 'plan', 'key'],
                properties: {
                    workspace: {
                        type: 'object',
                        required: ['id', 'name'],
                        properties: {
                            id: {
                                type: 'string',
                                format: 'uuid',
                            },
                            name: {
                                type: ['string', 'null'],
                            },
                        },
                    },
                    plan: {
                        type: 'string',
                    },
                    key: {
                        type: 'object',
                        required: ['name', 'scope'],
                        properties: {
                            name: {
                                type: 'string',
                            },
                            scope: {
                                type: 'string',
                                enum: ['read'],
                            },
                        },
                    },
                },
            },
            Bean: {
                type: 'object',
                required: [
                    'id',
                    'name',
                    'origin',
                    'region',
                    'farm',
                    'variety',
                    'process',
                    'altitude_masl',
                    'vendor',
                    'purchase_date',
                    'cost_per_kg',
                    'tasting_notes',
                    'low_stock_threshold_grams',
                    'created_at',
                    'updated_at',
                ],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    origin: {
                        type: ['string', 'null'],
                    },
                    region: {
                        type: ['string', 'null'],
                    },
                    farm: {
                        type: ['string', 'null'],
                    },
                    variety: {
                        type: ['string', 'null'],
                    },
                    process: {
                        type: ['string', 'null'],
                    },
                    altitude_masl: {
                        type: ['integer', 'null'],
                    },
                    vendor: {
                        type: ['string', 'null'],
                    },
                    purchase_date: {
                        type: ['string', 'null'],
                        format: 'date',
                    },
                    cost_per_kg: {
                        type: ['number', 'null'],
                    },
                    tasting_notes: {
                        type: ['string', 'null'],
                    },
                    low_stock_threshold_grams: {
                        type: ['integer', 'null'],
                    },
                    created_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            Blend: {
                type: 'object',
                required: ['id', 'name', 'description', 'components', 'updated_at'],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    description: {
                        type: ['string', 'null'],
                    },
                    components: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['bean_id', 'ratio_pct'],
                            properties: {
                                bean_id: {
                                    type: 'string',
                                    format: 'uuid',
                                },
                                ratio_pct: {
                                    type: 'number',
                                },
                            },
                        },
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            RoastEvent: {
                type: 'object',
                required: ['type', 'time_ms', 'temp_celsius', 'note'],
                properties: {
                    type: {
                        type: 'string',
                        description:
                            'Charge, TP, Yellow, FC, FC End, SC, Drop, or a name a user entered. Free text: escape before display.',
                    },
                    time_ms: {
                        type: 'integer',
                    },
                    temp_celsius: {
                        type: ['number', 'null'],
                    },
                    note: {
                        type: ['string', 'null'],
                    },
                },
            },
            Roast: {
                type: 'object',
                required: [
                    'id',
                    'batch_name',
                    'status',
                    'roasted_at',
                    'technician_name',
                    'bean_id',
                    'blend_id',
                    'profile_id',
                    'plan_batch_id',
                    'weight_grams',
                    'output_weight_grams',
                    'loss_pct',
                    'duration_ms',
                    'charge_temp_celsius',
                    'drop_temp_celsius',
                    'color_change_time_ms',
                    'first_crack_time_ms',
                    'roast_level',
                    'color_whole',
                    'color_ground',
                    'density_g_per_l',
                    'moisture_pct',
                    'ambient_temp_celsius',
                    'ambient_humidity_pct',
                    'machine',
                    'profile_batch_number',
                    'total_batch_number',
                    'notes',
                    'events',
                    'updated_at',
                ],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    batch_name: {
                        type: ['string', 'null'],
                    },
                    status: {
                        type: 'string',
                    },
                    roasted_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                    technician_name: {
                        type: ['string', 'null'],
                    },
                    bean_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    blend_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    profile_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    plan_batch_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    weight_grams: {
                        type: 'integer',
                    },
                    output_weight_grams: {
                        type: ['integer', 'null'],
                    },
                    loss_pct: {
                        type: ['number', 'null'],
                    },
                    duration_ms: {
                        type: ['integer', 'null'],
                    },
                    charge_temp_celsius: {
                        type: ['number', 'null'],
                    },
                    drop_temp_celsius: {
                        type: ['number', 'null'],
                    },
                    color_change_time_ms: {
                        type: ['integer', 'null'],
                    },
                    first_crack_time_ms: {
                        type: ['integer', 'null'],
                    },
                    roast_level: {
                        type: ['string', 'null'],
                    },
                    color_whole: {
                        type: ['number', 'null'],
                    },
                    color_ground: {
                        type: ['number', 'null'],
                    },
                    density_g_per_l: {
                        type: ['number', 'null'],
                    },
                    moisture_pct: {
                        type: ['number', 'null'],
                    },
                    ambient_temp_celsius: {
                        type: ['number', 'null'],
                    },
                    ambient_humidity_pct: {
                        type: ['number', 'null'],
                    },
                    machine: {
                        type: ['object', 'null'],
                        required: ['name', 'brand'],
                        properties: {
                            name: {
                                type: ['string', 'null'],
                            },
                            brand: {
                                type: ['string', 'null'],
                            },
                        },
                    },
                    profile_batch_number: {
                        type: ['integer', 'null'],
                    },
                    total_batch_number: {
                        type: ['integer', 'null'],
                    },
                    notes: {
                        type: ['string', 'null'],
                    },
                    events: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/RoastEvent',
                        },
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            Curves: {
                type: 'object',
                required: ['curves'],
                properties: {
                    curves: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['name', 'unit', 'points'],
                            properties: {
                                name: {
                                    type: 'string',
                                    enum: ['bean_temperature', 'environment_temperature'],
                                },
                                unit: {
                                    type: 'string',
                                    enum: ['CELSIUS'],
                                },
                                points: {
                                    type: 'array',
                                    maxItems: 20000,
                                    items: {
                                        type: 'object',
                                        required: ['time_ms', 'value'],
                                        properties: {
                                            time_ms: {
                                                type: 'integer',
                                                description: 'Milliseconds from Charge',
                                            },
                                            value: {
                                                type: 'number',
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
            Profile: {
                type: 'object',
                required: [
                    'id',
                    'name',
                    'description',
                    'target_level',
                    'batch_size_kg',
                    'charge_temp_celsius',
                    'drop_temp_celsius',
                    'duration_sec',
                    'dev_time_sec',
                    'dev_pct',
                    'loss_pct',
                    'default_bean_id',
                    'default_blend_id',
                    'source_roast_id',
                    'machine',
                    'updated_at',
                ],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    description: {
                        type: ['string', 'null'],
                    },
                    target_level: {
                        type: ['string', 'null'],
                    },
                    batch_size_kg: {
                        type: ['number', 'null'],
                    },
                    charge_temp_celsius: {
                        type: ['number', 'null'],
                    },
                    drop_temp_celsius: {
                        type: ['number', 'null'],
                    },
                    duration_sec: {
                        type: ['integer', 'null'],
                    },
                    dev_time_sec: {
                        type: ['integer', 'null'],
                    },
                    dev_pct: {
                        type: ['number', 'null'],
                    },
                    loss_pct: {
                        type: ['number', 'null'],
                    },
                    default_bean_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    default_blend_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    source_roast_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    machine: {
                        type: ['object', 'null'],
                        required: ['name', 'brand'],
                        properties: {
                            name: {
                                type: ['string', 'null'],
                            },
                            brand: {
                                type: ['string', 'null'],
                            },
                        },
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            Cupping: {
                type: 'object',
                required: ['id', 'title', 'held_at', 'ended_at', 'samples', 'updated_at'],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    title: {
                        type: ['string', 'null'],
                    },
                    held_at: {
                        type: ['string', 'null'],
                        format: 'date-time',
                    },
                    ended_at: {
                        type: ['string', 'null'],
                        format: 'date-time',
                    },
                    samples: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['id', 'label', 'roast_id', 'results'],
                            properties: {
                                id: {
                                    type: 'string',
                                    format: 'uuid',
                                },
                                label: {
                                    type: 'string',
                                },
                                roast_id: {
                                    type: ['string', 'null'],
                                    format: 'uuid',
                                },
                                results: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        required: ['total_score', 'scores', 'descriptors', 'defects', 'cupped_at'],
                                        properties: {
                                            total_score: {
                                                type: ['number', 'null'],
                                            },
                                            scores: {
                                                type: 'object',
                                                additionalProperties: {
                                                    type: ['number', 'null'],
                                                },
                                            },
                                            descriptors: {
                                                type: 'array',
                                                items: {
                                                    type: 'string',
                                                },
                                            },
                                            defects: {
                                                type: 'array',
                                                items: {},
                                            },
                                            cupped_at: {
                                                type: ['string', 'null'],
                                                format: 'date-time',
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            Plans: {
                type: 'object',
                required: ['days'],
                properties: {
                    days: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['date', 'batches'],
                            properties: {
                                date: {
                                    type: 'string',
                                    format: 'date',
                                },
                                batches: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        required: [
                                            'id',
                                            'bean_id',
                                            'blend_id',
                                            'profile_id',
                                            'batch_count',
                                            'batch_size_kg',
                                            'target_roasted_kg',
                                            'status',
                                        ],
                                        properties: {
                                            id: {
                                                type: 'string',
                                                format: 'uuid',
                                            },
                                            bean_id: {
                                                type: ['string', 'null'],
                                                format: 'uuid',
                                            },
                                            blend_id: {
                                                type: ['string', 'null'],
                                                format: 'uuid',
                                            },
                                            profile_id: {
                                                type: ['string', 'null'],
                                                format: 'uuid',
                                            },
                                            batch_count: {
                                                type: 'integer',
                                            },
                                            batch_size_kg: {
                                                type: 'number',
                                            },
                                            target_roasted_kg: {
                                                type: ['number', 'null'],
                                            },
                                            status: {
                                                type: 'string',
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
            Product: {
                type: 'object',
                required: ['id', 'name', 'sku', 'is_active', 'net_weight_grams', 'bean_id', 'blend_id', 'updated_at'],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    sku: {
                        type: ['string', 'null'],
                    },
                    is_active: {
                        type: 'boolean',
                    },
                    net_weight_grams: {
                        type: ['integer', 'null'],
                    },
                    bean_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    blend_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            GreenStock: {
                type: 'object',
                required: ['bean_id', 'name', 'on_hand_grams', 'low_stock_threshold_grams'],
                properties: {
                    bean_id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    on_hand_grams: {
                        type: 'integer',
                        description: 'Can be negative',
                    },
                    low_stock_threshold_grams: {
                        type: ['integer', 'null'],
                    },
                },
            },
            RoastedStock: {
                type: 'object',
                required: ['bean_id', 'blend_id', 'on_hand_grams'],
                properties: {
                    bean_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    blend_id: {
                        type: ['string', 'null'],
                        format: 'uuid',
                    },
                    on_hand_grams: {
                        type: 'integer',
                        description: 'Can be negative',
                    },
                },
            },
            ProductStock: {
                type: 'object',
                required: ['product_id', 'name', 'sku', 'is_active', 'on_hand_units'],
                properties: {
                    product_id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    name: {
                        type: 'string',
                    },
                    sku: {
                        type: ['string', 'null'],
                    },
                    is_active: {
                        type: 'boolean',
                    },
                    on_hand_units: {
                        type: 'integer',
                        description: 'Can be negative',
                    },
                },
            },
            Order: {
                type: 'object',
                required: [
                    'id',
                    'platform',
                    'platform_order_id',
                    'status',
                    'ordered_at',
                    'fulfilled_at',
                    'order_lines',
                    'updated_at',
                ],
                properties: {
                    id: {
                        type: 'string',
                        format: 'uuid',
                    },
                    platform: {
                        type: 'string',
                        enum: ['naver', 'shopify', 'cafe24', 'manual'],
                    },
                    platform_order_id: {
                        type: ['string', 'null'],
                    },
                    status: {
                        type: 'string',
                    },
                    ordered_at: {
                        type: ['string', 'null'],
                        format: 'date-time',
                    },
                    fulfilled_at: {
                        type: ['string', 'null'],
                        format: 'date-time',
                    },
                    order_lines: {
                        type: 'array',
                        items: {
                            type: 'object',
                            required: ['id', 'product_id', 'title', 'quantity', 'status'],
                            properties: {
                                id: {
                                    type: 'string',
                                    format: 'uuid',
                                },
                                product_id: {
                                    type: ['string', 'null'],
                                    format: 'uuid',
                                },
                                title: {
                                    type: ['string', 'null'],
                                },
                                quantity: {
                                    type: 'integer',
                                },
                                status: {
                                    type: ['string', 'null'],
                                },
                            },
                        },
                    },
                    updated_at: {
                        type: 'string',
                        format: 'date-time',
                    },
                },
            },
            BeanPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Bean',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            BlendPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Blend',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            RoastPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Roast',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            ProfilePage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Profile',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            CuppingPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Cupping',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            ProductPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Product',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            OrderPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/Order',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            GreenStockPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/GreenStock',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            RoastedStockPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/RoastedStock',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
            ProductStockPage: {
                type: 'object',
                required: ['items', 'next_cursor'],
                properties: {
                    items: {
                        type: 'array',
                        items: {
                            $ref: '#/components/schemas/ProductStock',
                        },
                    },
                    next_cursor: {
                        type: ['string', 'null'],
                        description: 'Opaque. Null on the last page.',
                    },
                },
            },
        },
    },
};
