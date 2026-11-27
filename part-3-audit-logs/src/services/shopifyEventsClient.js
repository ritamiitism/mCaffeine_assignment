export const GET_STORE_EVENTS_QUERY = `#graphql
  query GetStoreEvents($first: Int!, $after: String, $query: String) {
    events(first: $first, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        node {
          id
          createdAt
          message
          ... on BasicEvent {
            action
            appTitle
            attributeToApp
            attributeToUser
            author
            subjectType
            subjectId
            subject {
              __typename
              ... on Product {
                id
                title
              }
              ... on Collection {
                id
                title
              }
              ... on OnlineStoreTheme {
                id
                name
              }
            }
          }
        }
      }
    }
  }
`;

export function createShopifyEventsClient({ fetchImpl = globalThis.fetch, apiVersion = '2026-01' } = {}) {
  async function fetchRecentEvents({ shopDomain, accessToken, first = 20, query = null }) {
    const endpoint = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;

    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Shopify-Access-Token': accessToken,
      },
      body: JSON.stringify({
        query: GET_STORE_EVENTS_QUERY,
        variables: { first, after: null, query },
      }),
    });

    if (!response.ok) {
      throw new Error(`Shopify Events API HTTP ${response.status}`);
    }

    const json = await response.json();
    if (Array.isArray(json.errors) && json.errors.length > 0) {
      throw new Error(json.errors.map((e) => e.message).join('; '));
    }

    return (json.data?.events?.edges || []).map((edge) => edge.node);
  }

  return { fetchRecentEvents };
}
