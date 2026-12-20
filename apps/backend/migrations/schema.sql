--
-- PostgreSQL database dump
--

\restrict tUF07NWBIyBoffLToE0SeitR4QkNiJF7GirKbknzPG6fJr35GuUbD46h1N7i2kX

-- Dumped from database version 17.8 (Postgres.app)
-- Dumped by pg_dump version 18.2 (Postgres.app)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', 'public', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

-- *not* creating schema, since initdb creates it


--
-- Name: pg_stat_statements; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;


--
-- Name: EXTENSION pg_stat_statements; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_stat_statements IS 'track execution statistics of all SQL statements executed';


--
-- Name: postgis; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;


--
-- Name: EXTENSION postgis; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION postgis IS 'PostGIS geometry, geography, and raster spatial types and functions';


--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: compute_user_scopes_from_content_access(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.compute_user_scopes_from_content_access() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      scope_string TEXT;
      scope_group_id BIGINT;
    BEGIN
      IF NEW.status = 'active' THEN
        IF NEW.track_id IS NOT NULL THEN
          scope_string := 'track:' || NEW.track_id;
          INSERT INTO user_scopes (user_id, scope, expires_at, source_kind, source_id, created_at, updated_at)
          VALUES (NEW.user_id, scope_string, NEW.expires_at, 'grant', NEW.id, NOW(), NOW())
          ON CONFLICT (user_id, scope)
          DO UPDATE SET
            expires_at = CASE
              WHEN user_scopes.expires_at IS NULL OR NEW.expires_at IS NULL THEN NULL
              WHEN NEW.expires_at > user_scopes.expires_at THEN NEW.expires_at
              ELSE user_scopes.expires_at
            END,
            updated_at = NOW();
        END IF;

        IF NEW.group_role_id IS NOT NULL THEN
          scope_group_id := COALESCE(NEW.group_id, NEW.granted_by_group_id);
          IF scope_group_id IS NULL THEN
            RAISE WARNING 'Cannot create group role scope: missing group_id and granted_by_group_id for content_access %', NEW.id;
          ELSE
            scope_string := 'group_role:' || scope_group_id || ':' || NEW.group_role_id;
            INSERT INTO user_scopes (user_id, scope, expires_at, source_kind, source_id, created_at, updated_at)
            VALUES (NEW.user_id, scope_string, NEW.expires_at, 'grant', NEW.id, NOW(), NOW())
            ON CONFLICT (user_id, scope)
            DO UPDATE SET
              expires_at = CASE
                WHEN user_scopes.expires_at IS NULL OR NEW.expires_at IS NULL THEN NULL
                WHEN NEW.expires_at > user_scopes.expires_at THEN NEW.expires_at
                ELSE user_scopes.expires_at
              END,
              updated_at = NOW();
          END IF;
        END IF;

        IF NEW.track_id IS NULL AND NEW.group_role_id IS NULL AND NEW.granted_by_group_id IS NOT NULL THEN
          scope_string := 'group:' || NEW.granted_by_group_id;
          INSERT INTO user_scopes (user_id, scope, expires_at, source_kind, source_id, created_at, updated_at)
          VALUES (NEW.user_id, scope_string, NEW.expires_at, 'grant', NEW.id, NOW(), NOW())
          ON CONFLICT (user_id, scope)
          DO UPDATE SET
            expires_at = CASE
              WHEN user_scopes.expires_at IS NULL OR NEW.expires_at IS NULL THEN NULL
              WHEN NEW.expires_at > user_scopes.expires_at THEN NEW.expires_at
              ELSE user_scopes.expires_at
            END,
            updated_at = NOW();
        END IF;
      ELSE
        IF NEW.track_id IS NOT NULL THEN
          scope_string := 'track:' || NEW.track_id;
          DELETE FROM user_scopes
          WHERE user_id = NEW.user_id AND scope = scope_string AND source_kind = 'grant' AND source_id = NEW.id;
        END IF;

        IF NEW.group_role_id IS NOT NULL THEN
          scope_group_id := COALESCE(NEW.group_id, NEW.granted_by_group_id);
          IF scope_group_id IS NOT NULL THEN
            scope_string := 'group_role:' || scope_group_id || ':' || NEW.group_role_id;
            DELETE FROM user_scopes
            WHERE user_id = NEW.user_id AND scope = scope_string AND source_kind = 'grant' AND source_id = NEW.id;
          END IF;
        END IF;

        IF NEW.track_id IS NULL AND NEW.group_role_id IS NULL AND NEW.granted_by_group_id IS NOT NULL THEN
          scope_string := 'group:' || NEW.granted_by_group_id;
          DELETE FROM user_scopes
          WHERE user_id = NEW.user_id AND scope = scope_string AND source_kind = 'grant' AND source_id = NEW.id;
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$;


--
-- Name: compute_user_scopes_from_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.compute_user_scopes_from_role() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      role_scopes JSONB;
      scope_string TEXT;
    BEGIN
      -- Only process active role assignments
      IF NEW.active = true THEN
        -- Fetch the scopes array from the groups_roles table
        SELECT scopes INTO role_scopes
        FROM groups_roles
        WHERE id = NEW.group_role_id;
        
        -- If the role has scopes defined, insert them into user_scopes
        IF role_scopes IS NOT NULL THEN
          -- Iterate over each scope in the JSONB array
          FOR scope_string IN SELECT jsonb_array_elements_text(role_scopes)
          LOOP
            INSERT INTO user_scopes (user_id, scope, expires_at, source_kind, source_id, created_at, updated_at)
            VALUES (NEW.user_id, scope_string, NULL, 'role', NEW.id, NOW(), NOW())
            ON CONFLICT (user_id, scope) 
            DO UPDATE SET 
              updated_at = NOW();
          END LOOP;
        END IF;
      ELSE
        -- If role assignment is not active, remove the scopes
        -- We need to get the scopes from the role again to know what to delete
        SELECT scopes INTO role_scopes
        FROM groups_roles
        WHERE id = NEW.group_role_id;
        
        IF role_scopes IS NOT NULL THEN
          FOR scope_string IN SELECT jsonb_array_elements_text(role_scopes)
          LOOP
            DELETE FROM user_scopes 
            WHERE user_id = NEW.user_id 
              AND scope = scope_string 
              AND source_kind = 'role' 
              AND source_id = NEW.id;
          END LOOP;
        END IF;
      END IF;
      
      RETURN NEW;
    END;
    $$;


--
-- Name: delete_user(integer); Type: PROCEDURE; Schema: public; Owner: -
--



--
-- Name: activities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activities (
    id integer NOT NULL,
    actor_id bigint,
    reader_id bigint,
    post_id bigint,
    comment_id bigint,
    unread boolean DEFAULT true,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    meta jsonb DEFAULT '{}'::jsonb,
    parent_comment_id bigint,
    contribution_id bigint,
    project_contribution_id bigint,
    group_id bigint,
    other_group_id bigint,
    track_id bigint,
    funding_round_id bigint
);


--
-- Name: activity_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.activity_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: activity_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.activity_id_seq OWNED BY public.activities.id;


--
-- Name: activity_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_days (
    day date NOT NULL,
    group_id bigint DEFAULT 0 NOT NULL,
    user_id bigint NOT NULL,
    platform text DEFAULT 'unknown'::text NOT NULL
);


--
-- Name: activity_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_events (
    id bigint NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    event_type text NOT NULL,
    user_id bigint NOT NULL,
    group_id bigint DEFAULT 0 NOT NULL,
    object_type text,
    object_id bigint,
    target_user_id bigint,
    post_type text,
    platform text,
    properties jsonb,
    source text DEFAULT 'live'::text NOT NULL
);


--
-- Name: activity_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.activity_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: activity_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.activity_events_id_seq OWNED BY public.activity_events.id;


--
-- Name: metric_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metric_snapshots (
    group_id bigint NOT NULL,
    metric text NOT NULL,
    dimension text DEFAULT ''::text NOT NULL,
    period text NOT NULL,
    period_start date NOT NULL,
    value numeric(18,4) NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: activity_daily_counts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_daily_counts (
    day date NOT NULL,
    group_id bigint DEFAULT 0 NOT NULL,
    event_type text NOT NULL,
    post_type text DEFAULT ''::text NOT NULL,
    platform text DEFAULT ''::text NOT NULL,
    join_source text DEFAULT ''::text NOT NULL,
    is_public text DEFAULT ''::text NOT NULL,
    events integer NOT NULL
);


--
-- Name: agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agreements (
    id integer NOT NULL,
    title text,
    description text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.agreements_id_seq OWNED BY public.agreements.id;


--
-- Name: blocked_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blocked_users (
    id integer NOT NULL,
    user_id bigint,
    blocked_user_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: blocked_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.blocked_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: blocked_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.blocked_users_id_seq OWNED BY public.blocked_users.id;


--
-- Name: collections_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collections_posts (
    id integer NOT NULL,
    post_id bigint NOT NULL,
    user_id bigint NOT NULL,
    "order" integer DEFAULT 0,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    view_id bigint NOT NULL
);


--
-- Name: collections_posts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.collections_posts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: collections_posts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.collections_posts_id_seq OWNED BY public.collections_posts.id;


--
-- Name: comment_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.comment_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id bigint DEFAULT nextval('public.comment_seq'::regclass) NOT NULL,
    user_id bigint,
    post_id bigint,
    created_at timestamp with time zone,
    text text,
    active boolean,
    deactivated_reason character varying(255),
    deactivated_by_id bigint,
    deactivated_at timestamp with time zone,
    recent boolean,
    created_from character varying(255),
    comment_id bigint,
    edited_at timestamp with time zone
);


--
-- Name: comments_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments_tags (
    id integer NOT NULL,
    comment_id bigint,
    tag_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: comments_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.comments_tags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: comments_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.comments_tags_id_seq OWNED BY public.comments_tags.id;


--
-- Name: groups_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups_tags (
    id integer NOT NULL,
    tag_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    user_id bigint,
    description text,
    is_default boolean DEFAULT false,
    num_followers integer DEFAULT 0,
    visibility integer DEFAULT 1,
    group_id bigint NOT NULL
);


--
-- Name: communities_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.communities_tags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: communities_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.communities_tags_id_seq OWNED BY public.groups_tags.id;


--
-- Name: community_invite_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.community_invite_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: community_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.community_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: content_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_access (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    granted_by_group_id bigint NOT NULL,
    group_id bigint,
    product_id bigint,
    track_id integer,
    access_type character varying(50) NOT NULL,
    stripe_session_id character varying(255),
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    granted_by_id bigint,
    expires_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    stripe_subscription_id character varying(255),
    group_role_id integer,
    stripe_customer_id character varying(255)
);


--
-- Name: COLUMN content_access.stripe_subscription_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_access.stripe_subscription_id IS 'Stripe subscription ID for recurring access (null for one-time purchases)';


--
-- Name: COLUMN content_access.stripe_customer_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.content_access.stripe_customer_id IS 'Stripe customer id (cus_...) on the connected account; set at checkout completion';


--
-- Name: content_access_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.content_access_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: content_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.content_access_id_seq OWNED BY public.content_access.id;


--
-- Name: contributor_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.contributor_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: contributions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contributions (
    id bigint DEFAULT nextval('public.contributor_seq'::regclass) NOT NULL,
    post_id bigint NOT NULL,
    user_id bigint NOT NULL,
    contributed_at timestamp with time zone NOT NULL
);


--
-- Name: cookie_consents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cookie_consents (
    id integer NOT NULL,
    consent_id uuid NOT NULL,
    user_id bigint,
    settings jsonb DEFAULT '{}'::jsonb,
    version text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    ip_address text,
    user_agent text
);


--
-- Name: cookie_consents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cookie_consents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cookie_consents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cookie_consents_id_seq OWNED BY public.cookie_consents.id;


--
-- Name: device_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.device_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.devices (
    id bigint NOT NULL,
    user_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    badge_no integer DEFAULT 0,
    token character varying(255),
    enabled boolean DEFAULT true,
    platform character varying(255),
    version character varying(255),
    player_id character varying(255),
    tester boolean
);


--
-- Name: devices_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.devices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: devices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.devices_id_seq OWNED BY public.devices.id;


--
-- Name: drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.drafts (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    type character varying(20) NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    post_id bigint,
    group_id bigint,
    topic_id bigint,
    message_thread_id bigint,
    is_edit boolean DEFAULT false,
    navigate_to text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    post_type character varying(20)
);


--
-- Name: drafts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.drafts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: drafts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.drafts_id_seq OWNED BY public.drafts.id;


--
-- Name: email_enabled_testers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_enabled_testers (
    id integer NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: email_enabled_testers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.email_enabled_testers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: email_enabled_testers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.email_enabled_testers_id_seq OWNED BY public.email_enabled_testers.id;


--
-- Name: event_invitations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_invitations (
    id integer NOT NULL,
    user_id bigint,
    inviter_id bigint,
    event_id bigint,
    response character varying(255),
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    ical_sequence integer
);


--
-- Name: event_invitations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.event_invitations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: event_invitations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.event_invitations_id_seq OWNED BY public.event_invitations.id;


--
-- Name: event_responses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_responses (
    id integer NOT NULL,
    user_id bigint,
    post_id bigint,
    response character varying(255),
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: event_responses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.event_responses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: event_responses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.event_responses_id_seq OWNED BY public.event_responses.id;


--
-- Name: extensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.extensions (
    id integer NOT NULL,
    type text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: extensions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.extensions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: extensions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.extensions_id_seq OWNED BY public.extensions.id;


--
-- Name: flagged_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.flagged_items (
    id integer NOT NULL,
    user_id bigint,
    category character varying(255),
    reason text,
    link character varying(255),
    object_id bigint,
    object_type character varying(255)
);


--
-- Name: flagged_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.flagged_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: flagged_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.flagged_items_id_seq OWNED BY public.flagged_items.id;


--
-- Name: tag_follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tag_follows (
    id integer NOT NULL,
    tag_id bigint,
    user_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    new_post_count integer DEFAULT 0,
    group_id bigint NOT NULL,
    last_read_post_id bigint,
    settings jsonb DEFAULT '{}'::jsonb
);


--
-- Name: followed_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.followed_tags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: followed_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.followed_tags_id_seq OWNED BY public.tag_follows.id;


--
-- Name: follower_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.follower_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: funding_rounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.funding_rounds (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    criteria text,
    require_budget boolean DEFAULT false,
    voting_method character varying(255) NOT NULL,
    token_type character varying(255),
    total_tokens integer,
    min_token_allocation integer,
    max_token_allocation integer,
    submissions_open_at timestamp with time zone,
    submissions_close_at timestamp with time zone,
    voting_opens_at timestamp with time zone,
    voting_closes_at timestamp with time zone,
    submission_descriptor character varying(255),
    submission_descriptor_plural character varying(255),
    num_submissions integer DEFAULT 0,
    num_participants integer DEFAULT 0,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    submitter_roles jsonb DEFAULT '[]'::jsonb,
    voter_roles jsonb DEFAULT '[]'::jsonb,
    deactivated_at timestamp with time zone,
    hide_final_results_from_participants boolean DEFAULT false,
    allow_self_voting boolean DEFAULT false,
    allow_late_joiners boolean DEFAULT false,
    show_realtime_votes boolean DEFAULT false
);


--
-- Name: funding_rounds_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.funding_rounds_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: funding_rounds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.funding_rounds_id_seq OWNED BY public.funding_rounds.id;


--
-- Name: group_relationships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_relationships (
    id bigint NOT NULL,
    parent_group_id bigint NOT NULL,
    child_group_id bigint NOT NULL,
    active boolean DEFAULT true,
    role integer,
    settings jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    relationship_type integer DEFAULT 0 NOT NULL,
    description text
);


--
-- Name: group_connections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_connections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_connections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_connections_id_seq OWNED BY public.group_relationships.id;


--
-- Name: group_extensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_extensions (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    extension_id bigint NOT NULL,
    data jsonb,
    active boolean DEFAULT true,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: group_extensions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_extensions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_extensions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_extensions_id_seq OWNED BY public.group_extensions.id;


--
-- Name: group_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_invites (
    id bigint DEFAULT nextval('public.community_invite_seq'::regclass) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    invited_by_id bigint NOT NULL,
    used_by_id bigint,
    token text NOT NULL,
    used_at timestamp with time zone,
    email text NOT NULL,
    tag_id bigint,
    last_sent_at timestamp with time zone,
    sent_count integer DEFAULT 0,
    subject character varying(255),
    message text,
    expired_by_id bigint,
    expired_at timestamp with time zone,
    group_id bigint NOT NULL,
    group_role_id bigint
);


--
-- Name: group_invite_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_invite_links (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    access_code character varying(255) NOT NULL,
    name character varying(255),
    grant_access boolean DEFAULT true NOT NULL,
    granted_roles jsonb DEFAULT '[]'::jsonb NOT NULL,
    num_joined_users integer DEFAULT 0 NOT NULL,
    created_by_id bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by_id bigint
);


--
-- Name: group_invite_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_invite_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_invite_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_invite_links_id_seq OWNED BY public.group_invite_links.id;


--
-- Name: group_join_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_join_questions (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    question_id bigint NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: group_join_questions_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_join_questions_answers (
    id integer NOT NULL,
    question_id bigint NOT NULL,
    join_request_id bigint,
    answer text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    group_id bigint,
    user_id bigint
);


--
-- Name: group_join_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_join_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_join_questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_join_questions_id_seq OWNED BY public.group_join_questions.id;


--
-- Name: group_memberships; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_memberships (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    user_id bigint NOT NULL,
    active boolean DEFAULT true,
    settings jsonb,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    new_post_count integer DEFAULT 0,
    project_role_id bigint,
    nav_order integer,
    group_invite_link_id bigint
);


--
-- Name: group_memberships_group_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_memberships_group_roles (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    user_id bigint NOT NULL,
    group_role_id bigint NOT NULL,
    active boolean,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: group_memberships_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_memberships_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_memberships_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_memberships_id_seq OWNED BY public.group_memberships.id;


--
-- Name: group_relationship_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_relationship_invites (
    id integer NOT NULL,
    from_group_id bigint NOT NULL,
    to_group_id bigint NOT NULL,
    type integer NOT NULL,
    created_by_id bigint NOT NULL,
    created_at timestamp with time zone,
    status integer DEFAULT 0,
    processed_by_id bigint,
    processed_at timestamp with time zone,
    canceled_by_id bigint,
    canceled_at timestamp with time zone,
    sent_count integer,
    last_sent_at timestamp with time zone,
    subject text,
    message text,
    updated_at timestamp with time zone
);


--
-- Name: group_relationship_invites_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_relationship_invites_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_relationship_invites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_relationship_invites_id_seq OWNED BY public.group_relationship_invites.id;


--
-- Name: group_roles_responsibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_roles_responsibilities (
    id integer NOT NULL,
    group_role_id bigint,
    responsibility_id bigint
);


--
-- Name: group_roles_responsibilities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_roles_responsibilities_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_roles_responsibilities_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_roles_responsibilities_id_seq OWNED BY public.group_roles_responsibilities.id;


--
-- Name: group_to_group_join_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_to_group_join_questions (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    question_id bigint NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: group_to_group_join_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_to_group_join_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_to_group_join_questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_to_group_join_questions_id_seq OWNED BY public.group_to_group_join_questions.id;


--
-- Name: group_to_group_join_request_question_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_to_group_join_request_question_answers (
    id integer NOT NULL,
    question_id bigint NOT NULL,
    join_request_id bigint NOT NULL,
    answer text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: group_to_group_join_request_question_answers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_to_group_join_request_question_answers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_to_group_join_request_question_answers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_to_group_join_request_question_answers_id_seq OWNED BY public.group_to_group_join_request_question_answers.id;


--
-- Name: group_view_pins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_view_pins (
    id bigint NOT NULL,
    view_id bigint NOT NULL,
    post_id bigint NOT NULL,
    pinned_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: group_view_pins_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_view_pins_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_view_pins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_view_pins_id_seq OWNED BY public.group_view_pins.id;


--
-- Name: group_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_views (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    name character varying(255),
    type character varying(255) NOT NULL,
    "order" integer,
    icon character varying(255),
    page_content text,
    link text,
    post_id bigint,
    user_id bigint,
    linked_group_id bigint,
    topics jsonb DEFAULT '[]'::jsonb NOT NULL,
    settings jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: group_views_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_views_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_views_id_seq OWNED BY public.group_views.id;


--
-- Name: group_views_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_views_users (
    id bigint NOT NULL,
    view_id bigint NOT NULL,
    user_id bigint NOT NULL,
    new_post_count integer DEFAULT 0 NOT NULL,
    last_read_post_id bigint,
    settings jsonb,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: group_views_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_views_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_views_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_views_users_id_seq OWNED BY public.group_views_users.id;


--
-- Name: group_view_design_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_view_design_sessions (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    view_id bigint,
    messages jsonb DEFAULT '[]'::jsonb NOT NULL,
    draft jsonb,
    version integer DEFAULT 1 NOT NULL,
    updated_by_id bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: group_view_design_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_view_design_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_view_design_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_view_design_sessions_id_seq OWNED BY public.group_view_design_sessions.id;


--
-- Name: groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups (
    id bigint NOT NULL,
    active boolean DEFAULT true,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    name character varying(255) NOT NULL,
    slug character varying(255) NOT NULL,
    description text,
    location character varying(255),
    location_id bigint,
    avatar_url character varying(255),
    banner_url character varying(255),
    visibility integer DEFAULT 1,
    accessibility integer DEFAULT 1,
    created_by_id bigint,
    access_code character varying(255),
    lift_admin_invite_limits boolean DEFAULT false NOT NULL,
    settings jsonb,
    num_members integer,
    num_open_join_requests integer DEFAULT 0 NOT NULL,
    slack_hook_url text,
    slack_team text,
    slack_configure_url text,
    type text,
    geo_shape public.geometry(Geometry,4326),
    type_descriptor character varying(255) DEFAULT NULL::character varying,
    type_descriptor_plural character varying(255) DEFAULT NULL::character varying,
    steward_descriptor character varying(255) DEFAULT NULL::character varying,
    steward_descriptor_plural character varying(255) DEFAULT NULL::character varying,
    about_video_uri character varying(255),
    allow_in_public boolean DEFAULT false,
    purpose text,
    welcome_page text,
    website_url text,
    calendar_token character varying(255),
    home_route character varying(255),
    menu_view_count integer DEFAULT 0 NOT NULL,
    more_spaces_count integer DEFAULT 0 NOT NULL,
    stripe_account_id bigint,
    stripe_charges_enabled boolean DEFAULT false,
    stripe_payouts_enabled boolean DEFAULT false,
    stripe_details_submitted boolean DEFAULT false,
    paywall boolean DEFAULT false,
    stripe_sales_paused boolean DEFAULT false NOT NULL,
    stripe_sales_paused_at timestamp with time zone,
    stripe_sales_paused_reason text,
    parent_id bigint,
    accepted_post_types jsonb,
    required_roles jsonb,
    icon character varying(255),
    track_id bigint,
    funding_round_id bigint,
    status character varying(255) DEFAULT 'published'::character varying NOT NULL,
    hylo_pro_stripe_customer_id character varying(255)
);


--
-- Name: COLUMN groups.hylo_pro_stripe_customer_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.groups.hylo_pro_stripe_customer_id IS 'Hylo Pro billing: the customer (cus_...) on the Hylo platform Stripe account this group pays Hylo Pro with. Not the Stripe Connect account (stripe_account_id) used for paid content.';


--
-- Name: COLUMN groups.paywall; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.groups.paywall IS 'Whether this group requires purchased membership';


--
-- Name: COLUMN groups.stripe_sales_paused; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.groups.stripe_sales_paused IS 'When true, checkout session creation for this group is blocked by Hylo';


--
-- Name: groups_agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups_agreements (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    agreement_id bigint NOT NULL,
    active boolean DEFAULT true,
    "order" integer,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: groups_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.groups_agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: groups_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.groups_agreements_id_seq OWNED BY public.groups_agreements.id;


--
-- Name: groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.groups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: groups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.groups_id_seq OWNED BY public.groups.id;


--
-- Name: groups_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups_posts (
    post_id bigint NOT NULL,
    id integer NOT NULL,
    group_id bigint NOT NULL,
    task_status_id bigint,
    task_position double precision
);


--
-- Name: groups_posts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.groups_posts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: groups_posts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.groups_posts_id_seq OWNED BY public.groups_posts.id;


--
-- Name: groups_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups_roles (
    id integer NOT NULL,
    group_id bigint,
    name character varying(255),
    emoji character varying(255),
    color character varying(255),
    active boolean,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    description character varying(255),
    scopes jsonb,
    type character varying(255) DEFAULT 'custom'::character varying NOT NULL
);


--
-- Name: COLUMN groups_roles.scopes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.groups_roles.scopes IS 'Array of scope strings that this role grants';


--
-- Name: groups_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.groups_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: groups_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.groups_roles_id_seq OWNED BY public.groups_roles.id;


--
-- Name: groups_suggested_skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.groups_suggested_skills (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    skill_id bigint NOT NULL,
    created_at timestamp with time zone
);


--
-- Name: groups_suggested_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.groups_suggested_skills_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: groups_suggested_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.groups_suggested_skills_id_seq OWNED BY public.groups_suggested_skills.id;


--
-- Name: hylo_pro_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hylo_pro_subscriptions (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    source character varying(16) DEFAULT 'stripe'::character varying NOT NULL,
    status character varying(32) NOT NULL,
    "interval" character varying(16),
    stripe_customer_id character varying(255),
    stripe_subscription_id character varying(255),
    stripe_price_id character varying(255),
    current_period_start timestamp with time zone,
    current_period_end timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    cancel_at timestamp with time zone,
    canceled_at timestamp with time zone,
    ended_at timestamp with time zone,
    expires_at timestamp with time zone,
    granted_by_id bigint,
    note text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    refunded_at timestamp with time zone,
    tier character varying(16) DEFAULT 'pro'::character varying NOT NULL,
    features jsonb,
    amount integer,
    currency character varying(3),
    interval_count integer,
    discount_coupon_id character varying(255),
    discount_percent_off numeric(7,4),
    discount_amount_off integer,
    discount_currency character varying(3),
    discount_duration character varying(16),
    discount_ends_at timestamp with time zone,
    CONSTRAINT hylo_pro_subscriptions_source_check CHECK (((source)::text = ANY ((ARRAY['stripe'::character varying, 'manual'::character varying])::text[]))),
    CONSTRAINT hylo_pro_subscriptions_tier_check CHECK (((tier)::text = ANY ((ARRAY['pro'::character varying, 'pro_plus'::character varying, 'custom'::character varying])::text[])))
);


--
-- Name: hylo_pro_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.hylo_pro_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: hylo_pro_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.hylo_pro_subscriptions_id_seq OWNED BY public.hylo_pro_subscriptions.id;


--
-- Name: invitation_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invitation_sends (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    group_id bigint NOT NULL,
    recipients integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: invitation_sends_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.invitation_sends_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: invitation_sends_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.invitation_sends_id_seq OWNED BY public.invitation_sends.id;


--
-- Name: invite_request_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.invite_request_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: join_request_question_answers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.join_request_question_answers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: join_request_question_answers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.join_request_question_answers_id_seq OWNED BY public.group_join_questions_answers.id;


--
-- Name: join_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.join_requests (
    id integer NOT NULL,
    user_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    status integer,
    group_id bigint NOT NULL,
    processed_by_id bigint
);


--
-- Name: join_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.join_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: join_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.join_requests_id_seq OWNED BY public.join_requests.id;


--
-- Name: knex_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.knex_migrations (
    id integer NOT NULL,
    name character varying(255),
    batch integer,
    migration_time timestamp with time zone
);


--
-- Name: knex_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.knex_migrations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: knex_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.knex_migrations_id_seq OWNED BY public.knex_migrations.id;


--
-- Name: knex_migrations_lock; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.knex_migrations_lock (
    is_locked integer
);


--
-- Name: link_previews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.link_previews (
    id integer NOT NULL,
    url text,
    done boolean DEFAULT false,
    title text,
    description text,
    image_url text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    image_width integer,
    image_height integer
);


--
-- Name: link_previews_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.link_previews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: link_previews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.link_previews_id_seq OWNED BY public.link_previews.id;


--
-- Name: linked_account_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.linked_account_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: linked_account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.linked_account (
    id bigint DEFAULT nextval('public.linked_account_seq'::regclass) NOT NULL,
    user_id bigint,
    provider_user_id character varying(255),
    provider_key character varying(255)
);


--
-- Name: locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.locations (
    id integer NOT NULL,
    center public.geometry(Point,4326),
    bbox public.geometry(Polygon,4326),
    geometry public.geometry(Polygon,4326),
    full_text character varying(255),
    address_number character varying(255),
    address_street character varying(255),
    city character varying(255),
    locality character varying(255),
    region character varying(255),
    neighborhood character varying(255),
    postcode character varying(255),
    country_code character varying(255),
    accuracy character varying(255),
    wikidata character varying(255),
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    country character varying(255)
);


--
-- Name: locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.locations_id_seq OWNED BY public.locations.id;


--
-- Name: group_member_effective_roles; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.group_member_effective_roles AS
 SELECT group_memberships_group_roles.user_id,
    group_memberships_group_roles.group_id,
    group_memberships_group_roles.group_role_id
   FROM public.group_memberships_group_roles
  WHERE (group_memberships_group_roles.active IS NOT FALSE)
UNION
 SELECT gm.user_id,
    gm.group_id,
    gr.id AS group_role_id
   FROM (public.group_memberships gm
     JOIN public.groups_roles gr ON (((gr.group_id = gm.group_id) AND ((gr.type)::text = 'all_members'::text) AND (gr.active = true))))
  WHERE (gm.active = true);


--
-- Name: lock_monitor; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.lock_monitor AS
 SELECT COALESCE(((blockingl.relation)::regclass)::text, blockingl.locktype) AS locked_item,
    (now() - blockeda.query_start) AS waiting_duration,
    blockeda.pid AS blocked_pid,
    blockeda.query AS blocked_query,
    blockedl.mode AS blocked_mode,
    blockinga.pid AS blocking_pid,
    blockinga.query AS blocking_query,
    blockingl.mode AS blocking_mode
   FROM (((pg_locks blockedl
     JOIN pg_stat_activity blockeda ON ((blockedl.pid = blockeda.pid)))
     JOIN pg_locks blockingl ON ((((blockingl.transactionid = blockedl.transactionid) OR ((blockingl.relation = blockedl.relation) AND (blockingl.locktype = blockedl.locktype))) AND (blockedl.pid <> blockingl.pid))))
     JOIN pg_stat_activity blockinga ON (((blockingl.pid = blockinga.pid) AND (blockinga.datid = blockeda.datid))))
  WHERE ((NOT blockedl.granted) AND (blockinga.datname = current_database()));


--
-- Name: media_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.media_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id bigint DEFAULT nextval('public.media_seq'::regclass) NOT NULL,
    type character varying(255),
    url text,
    thumbnail_url character varying(255),
    created_at timestamp with time zone,
    post_id bigint,
    name text,
    width integer,
    height integer,
    comment_id bigint,
    "position" integer DEFAULT 0
);


--
-- Name: members_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.members_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: members_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.members_roles_id_seq OWNED BY public.group_memberships_group_roles.id;


--
-- Name: moderation_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.moderation_actions (
    id integer NOT NULL,
    text text,
    reporter_id bigint NOT NULL,
    post_id bigint,
    status text,
    anonymous text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    group_id bigint,
    comment_id bigint,
    reported_user_id bigint,
    message_thread_id bigint,
    queue character varying(16) DEFAULT 'group'::character varying NOT NULL,
    category character varying(32),
    resolved_by_id bigint,
    resolved_at timestamp with time zone,
    CONSTRAINT moderation_actions_queue_check CHECK (((queue)::text = ANY (ARRAY['group'::text, 'staff'::text])))
);


--
-- Name: moderation_actions_agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.moderation_actions_agreements (
    id integer NOT NULL,
    moderation_action_id bigint NOT NULL,
    agreement_id bigint NOT NULL
);


--
-- Name: moderation_actions_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.moderation_actions_agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: moderation_actions_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.moderation_actions_agreements_id_seq OWNED BY public.moderation_actions_agreements.id;


--
-- Name: moderation_actions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.moderation_actions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: moderation_actions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.moderation_actions_id_seq OWNED BY public.moderation_actions.id;


--
-- Name: moderation_actions_platform_agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.moderation_actions_platform_agreements (
    id integer NOT NULL,
    moderation_action_id integer,
    platform_agreement_id integer
);


--
-- Name: moderation_actions_platform_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.moderation_actions_platform_agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: moderation_actions_platform_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.moderation_actions_platform_agreements_id_seq OWNED BY public.moderation_actions_platform_agreements.id;


--
-- Name: notification_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notification_status_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notification_status_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id integer NOT NULL,
    activity_id bigint,
    sent_at timestamp with time zone,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    failed_at timestamp with time zone,
    medium integer,
    user_id bigint,
    processing_started_at timestamp with time zone
);


--
-- Name: notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.notifications_id_seq OWNED BY public.notifications.id;


--
-- Name: oidc_payloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oidc_payloads (
    id character varying(255) NOT NULL,
    type character varying(255) NOT NULL,
    payload jsonb,
    grant_id character varying(255),
    user_code character varying(255),
    uid character varying(255),
    expires_at timestamp with time zone,
    consumed_at timestamp with time zone
);


--
-- Name: org_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.org_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: platform_agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_agreements (
    id integer NOT NULL,
    text text,
    type text
);


--
-- Name: platform_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.platform_agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: platform_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.platform_agreements_id_seq OWNED BY public.platform_agreements.id;


--
-- Name: post_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.post_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: post_view_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.post_view_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts (
    id bigint DEFAULT nextval('public.post_seq'::regclass) NOT NULL,
    name text,
    description text,
    type character varying(255),
    created_at timestamp with time zone,
    user_id bigint,
    num_people_reacts integer,
    num_comments integer,
    active boolean,
    deactivated_by_id bigint,
    deactivated_at timestamp with time zone,
    deactivated_reason character varying(255),
    fulfilled_at timestamp with time zone,
    updated_at timestamp with time zone,
    visibility integer DEFAULT 0,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    location character varying(255),
    created_from character varying(255),
    parent_post_id bigint,
    link_preview_id bigint,
    is_project_request boolean DEFAULT false,
    announcement boolean DEFAULT false,
    start_time timestamp with time zone,
    end_time timestamp with time zone,
    accept_contributions boolean DEFAULT false,
    location_id bigint,
    is_public boolean DEFAULT false,
    donations_link character varying(255),
    project_management_link character varying(255),
    meeting_link character varying(255),
    link_preview_featured boolean DEFAULT false,
    reactions_summary jsonb,
    timezone character varying(255),
    quorum bigint,
    proposal_status text,
    proposal_outcome text,
    voting_method text,
    proposal_vote_limit integer,
    proposal_strict boolean DEFAULT false,
    anonymous_voting text,
    edited_at timestamp with time zone,
    flagged_groups bigint[],
    completion_action character varying(255),
    completion_action_settings jsonb DEFAULT '{}'::jsonb,
    num_people_completed integer DEFAULT 0,
    num_commenters integer DEFAULT 0,
    budget character varying(255),
    ical_sequence integer,
    tag_names text[] DEFAULT '{}'::text[] NOT NULL,
    notice_data jsonb,
    group_admins_can_edit boolean DEFAULT false
);


--
-- Name: posts_about_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts_about_users (
    post_id bigint,
    user_id bigint
);


--
-- Name: posts_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts_tags (
    id integer NOT NULL,
    post_id bigint,
    tag_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    selected boolean
);


--
-- Name: posts_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.posts_tags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: posts_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.posts_tags_id_seq OWNED BY public.posts_tags.id;


--
-- Name: posts_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts_users (
    id integer NOT NULL,
    user_id bigint,
    post_id bigint,
    last_read_at timestamp with time zone,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    project_role_id bigint,
    following boolean DEFAULT true,
    active boolean DEFAULT true,
    clickthrough boolean,
    completed_at timestamp with time zone,
    completion_response jsonb DEFAULT '[]'::jsonb,
    saved_at timestamp with time zone,
    tokens_allocated_to integer DEFAULT 0,
    muted_at timestamp with time zone
);


--
-- Name: posts_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.posts_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: posts_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.posts_users_id_seq OWNED BY public.posts_users.id;


--
-- Name: project_contributions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_contributions (
    id integer NOT NULL,
    user_id bigint,
    post_id bigint,
    amount integer,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: project_contributions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.project_contributions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: project_contributions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.project_contributions_id_seq OWNED BY public.project_contributions.id;


--
-- Name: project_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project_roles (
    id bigint NOT NULL,
    name character varying(255),
    post_id bigint
);


--
-- Name: project_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.project_roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: project_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.project_roles_id_seq OWNED BY public.project_roles.id;


--
-- Name: proposal_options; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.proposal_options (
    id integer NOT NULL,
    post_id bigint NOT NULL,
    emoji text,
    color text,
    text text NOT NULL
);


--
-- Name: proposal_options_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.proposal_options_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: proposal_options_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.proposal_options_id_seq OWNED BY public.proposal_options.id;


--
-- Name: proposal_votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.proposal_votes (
    id integer NOT NULL,
    post_id bigint NOT NULL,
    option_id bigint NOT NULL,
    user_id bigint NOT NULL,
    created_at timestamp with time zone
);


--
-- Name: proposal_votes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.proposal_votes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: proposal_votes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.proposal_votes_id_seq OWNED BY public.proposal_votes.id;


--
-- Name: users_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id bigint DEFAULT nextval('public.users_seq'::regclass) NOT NULL,
    email character varying(255) NOT NULL,
    name character varying(255),
    avatar_url character varying(255),
    first_name character varying(255),
    last_name character varying(255),
    last_login_at timestamp with time zone,
    active boolean,
    email_validated boolean,
    created_at timestamp with time zone,
    date_deactivated timestamp with time zone,
    bio text,
    banner_url character varying(255),
    work text,
    intention text,
    extra_info text,
    new_notification_count integer DEFAULT 0,
    updated_at timestamp with time zone,
    settings jsonb DEFAULT '{}'::jsonb,
    location character varying(255),
    tagline character varying(255),
    location_id bigint,
    contact_email character varying(255),
    contact_phone character varying(255),
    last_active_at timestamp with time zone,
    calendar_token character varying(255),
    is_profile_public boolean DEFAULT false
);


--
-- Name: user_profile_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.api_keys (
    id serial PRIMARY KEY,
    user_id bigint NOT NULL,
    name character varying(80) NOT NULL,
    token_hash character varying(64) NOT NULL UNIQUE,
    last_four character varying(4) NOT NULL,
    scope character varying(16) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_used_at timestamp with time zone,
    last_used_ip character varying(45),
    revoked_at timestamp with time zone,
    expiry_reminder_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


CREATE TABLE public.user_profile_links (
    id integer NOT NULL,
    user_id bigint NOT NULL,
    url character varying(255) NOT NULL,
    title character varying(255),
    icon_url character varying(255),
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: user_profile_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_profile_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_profile_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_profile_links_id_seq OWNED BY public.user_profile_links.id;


--
-- Name: user_profile_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profile_links ALTER COLUMN id SET DEFAULT nextval('public.user_profile_links_id_seq'::regclass);


--
-- Name: user_profile_links user_profile_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profile_links
    ADD CONSTRAINT user_profile_links_pkey PRIMARY KEY (id);


--
-- Name: user_profile_links_user_id_sort_order_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_profile_links_user_id_sort_order_index ON public.user_profile_links USING btree (user_id, sort_order);


--
-- Name: push_notification_testers; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.push_notification_testers AS
 SELECT u.id AS user_id,
    u.name,
    (u.settings -> 'dm_notifications'::text),
    d.id AS device_id,
    d.created_at,
    d.updated_at,
    d.player_id,
    d.platform,
    d.tester
   FROM (public.devices d
     LEFT JOIN public.users u ON ((u.id = d.user_id)))
  WHERE (d.player_id IS NOT NULL)
  ORDER BY d.created_at;


--
-- Name: push_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_notifications (
    id integer NOT NULL,
    queued_at timestamp with time zone,
    sent_at timestamp with time zone,
    alert character varying(255) DEFAULT ''::character varying,
    badge_no integer DEFAULT 0,
    platform character varying(255),
    path character varying(255),
    disabled boolean,
    device_id bigint,
    user_id bigint
);


--
-- Name: questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.questions (
    id integer NOT NULL,
    text text,
    created_at timestamp with time zone
);


--
-- Name: questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.questions_id_seq OWNED BY public.questions.id;


--
-- Name: queued_pushes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.queued_pushes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: queued_pushes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.queued_pushes_id_seq OWNED BY public.push_notifications.id;


--
-- Name: vote_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.vote_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: reactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reactions (
    id bigint DEFAULT nextval('public.vote_seq'::regclass) NOT NULL,
    user_id bigint,
    entity_id bigint,
    date_reacted timestamp with time zone,
    emoji_base text,
    emoji_full text,
    emoji_label text,
    entity_type text
);


--
-- Name: responsibilities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.responsibilities (
    id integer NOT NULL,
    title text NOT NULL,
    description text,
    type text,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    group_id bigint
);


--
-- Name: responsibilities_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.responsibilities_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: responsibilities_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.responsibilities_id_seq OWNED BY public.responsibilities.id;


--
-- Name: saved_search_topics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_search_topics (
    id integer NOT NULL,
    tag_id bigint NOT NULL,
    saved_search_id bigint NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: saved_search_topics_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.saved_search_topics_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: saved_search_topics_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.saved_search_topics_id_seq OWNED BY public.saved_search_topics.id;


--
-- Name: saved_searches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saved_searches (
    id integer NOT NULL,
    user_id bigint NOT NULL,
    name character varying(255),
    context character varying(255) NOT NULL,
    group_id bigint,
    is_active boolean DEFAULT true,
    search_text character varying(255),
    post_types character varying(255)[],
    bounding_box public.geometry(Polygon,4326),
    last_post_id bigint,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: COLUMN saved_searches.group_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.saved_searches.group_id IS 'If context is "community" or "network", this represents the community or network id';


--
-- Name: saved_searches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.saved_searches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: saved_searches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.saved_searches_id_seq OWNED BY public.saved_searches.id;


--
-- Name: security_role_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.security_role_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: skill_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.skill_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: skills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.skills (
    id integer NOT NULL,
    name character varying(255)
);


--
-- Name: skills_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.skills_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.skills_id_seq OWNED BY public.skills.id;


--
-- Name: skills_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.skills_users (
    id integer NOT NULL,
    skill_id bigint,
    user_id bigint,
    type integer DEFAULT 0
);


--
-- Name: skills_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.skills_users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: skills_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.skills_users_id_seq OWNED BY public.skills_users.id;


--
-- Name: open_collective_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.open_collective_orders (
    id integer NOT NULL,
    oc_order_id text NOT NULL,
    oc_account_id text,
    oc_account_slug text,
    account_type text,
    is_incognito boolean DEFAULT false NOT NULL,
    status text,
    frequency text,
    currency text,
    oc_created_at timestamp with time zone,
    last_charged_at timestamp with time zone,
    tags text[],
    raw jsonb,
    attributed_group_id bigint,
    attributed_by_id bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: open_collective_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.open_collective_orders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: open_collective_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.open_collective_orders_id_seq OWNED BY public.open_collective_orders.id;


--
-- Name: support_intents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.support_intents (
    id integer NOT NULL,
    token text NOT NULL,
    user_id bigint NOT NULL,
    group_id bigint,
    oc_order_id text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: support_intents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.support_intents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: support_intents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.support_intents_id_seq OWNED BY public.support_intents.id;


--
-- Name: supporter_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supporter_grants (
    id integer NOT NULL,
    user_id bigint,
    group_id bigint,
    note text,
    expires_at timestamp with time zone,
    granted_by_id bigint,
    revoked_at timestamp with time zone,
    revoked_by_id bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT supporter_grants_one_target CHECK (((user_id IS NULL) <> (group_id IS NULL)))
);


--
-- Name: supporter_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.supporter_grants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: supporter_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.supporter_grants_id_seq OWNED BY public.supporter_grants.id;


--
-- Name: supporter_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supporter_links (
    id integer NOT NULL,
    user_id bigint NOT NULL,
    oc_account_id text NOT NULL,
    oc_account_slug text,
    method text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: supporter_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.supporter_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: supporter_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.supporter_links_id_seq OWNED BY public.supporter_links.id;


--
-- Name: site_banners; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_banners (
    id integer NOT NULL,
    title text,
    text text,
    type text DEFAULT 'info'::text,
    action_text text,
    action_url text,
    created_by_id bigint,
    published_at timestamp with time zone,
    unpublished_at timestamp with time zone,
    show_to_new_users boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: site_banners_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.site_banners_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: site_banners_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.site_banners_id_seq OWNED BY public.site_banners.id;


--
-- Name: site_banners_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_banners_users (
    id integer NOT NULL,
    site_banner_id integer,
    user_id bigint,
    dismissed_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: site_banners_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.site_banners_users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: site_banners_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.site_banners_users_id_seq OWNED BY public.site_banners_users.id;


--
-- Name: stripe_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_accounts (
    id bigint NOT NULL,
    stripe_account_external_id character varying(255),
    refresh_token character varying(255)
);


--
-- Name: stripe_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stripe_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stripe_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stripe_accounts_id_seq OWNED BY public.stripe_accounts.id;


--
-- Name: stripe_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_logs (
    id bigint NOT NULL,
    stripe_account_id bigint,
    group_id bigint,
    content_access_id bigint,
    log_type character varying(32) NOT NULL,
    external_id character varying(255),
    alert_type character varying(64),
    threshold_triggered text,
    charge_id character varying(255),
    amount integer,
    currency character varying(3),
    reason character varying(255),
    status character varying(64),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: COLUMN stripe_logs.log_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_logs.log_type IS 'refund, dispute, alert';


--
-- Name: COLUMN stripe_logs.external_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_logs.external_id IS 'charge id for refunds, dispute id for disputes';


--
-- Name: COLUMN stripe_logs.alert_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_logs.alert_type IS 'dispute_rate_warning, dispute_rate_critical, dispute_spike';


--
-- Name: COLUMN stripe_logs.amount; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_logs.amount IS 'Amount in smallest currency unit (e.g. cents)';


--
-- Name: stripe_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stripe_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stripe_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stripe_logs_id_seq OWNED BY public.stripe_logs.id;


--
-- Name: stripe_products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_products (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    stripe_product_id character varying(255) NOT NULL,
    stripe_price_id character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    price_in_cents integer NOT NULL,
    currency character varying(3) DEFAULT 'usd'::character varying NOT NULL,
    track_id integer,
    access_grants jsonb DEFAULT '{}'::jsonb,
    renewal_policy character varying(20) DEFAULT 'manual'::character varying,
    duration character varying(20),
    publish_status character varying(20) DEFAULT 'unpublished'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: COLUMN stripe_products.access_grants; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_products.access_grants IS 'Defines what access this product grants - groups, tracks, roles';


--
-- Name: COLUMN stripe_products.renewal_policy; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_products.renewal_policy IS 'Renewal policy: automatic or manual';


--
-- Name: COLUMN stripe_products.duration; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_products.duration IS 'Duration: month, season, annual, lifetime, or null for no expiration';


--
-- Name: COLUMN stripe_products.publish_status; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_products.publish_status IS 'Publish status: unpublished, unlisted, published, archived';


--
-- Name: COLUMN stripe_products.metadata; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.stripe_products.metadata IS 'Presentation / checkout options: buyButtonText, slidingScale (not access scopes)';


--
-- Name: stripe_products_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stripe_products_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stripe_products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stripe_products_id_seq OWNED BY public.stripe_products.id;


--
-- Name: stripe_webhook_processed_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_webhook_processed_events (
    stripe_event_id character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: subscription_change_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscription_change_events (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    group_id bigint NOT NULL,
    correlation_id character varying(64) NOT NULL,
    from_product_id bigint,
    to_product_id bigint,
    mode character varying(64) NOT NULL,
    stripe_subscription_id character varying(255),
    stripe_customer_id character varying(255),
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    pending_effective_at timestamp with time zone,
    applied_at timestamp with time zone,
    error_message text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: subscription_change_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.subscription_change_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: subscription_change_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.subscription_change_events_id_seq OWNED BY public.subscription_change_events.id;


--
-- Name: tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tags (
    id bigint NOT NULL,
    name character varying(255) NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tags_id_seq OWNED BY public.tags.id;


--
-- Name: task_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_events (
    id bigint NOT NULL,
    post_id bigint NOT NULL,
    group_id bigint,
    actor_id bigint,
    type character varying(255) NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: task_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_events_id_seq OWNED BY public.task_events.id;


--
-- Name: task_statuses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_statuses (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    name character varying(255) NOT NULL,
    category character varying(255) DEFAULT 'active'::character varying NOT NULL,
    "order" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: task_statuses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.task_statuses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: task_statuses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.task_statuses_id_seq OWNED BY public.task_statuses.id;


--
-- Name: thank_you_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.thank_you_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: thanks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.thanks (
    id bigint DEFAULT nextval('public.thank_you_seq'::regclass) NOT NULL,
    comment_id bigint NOT NULL,
    date_thanked timestamp with time zone NOT NULL,
    user_id bigint NOT NULL,
    thanked_by_id bigint NOT NULL
);


--
-- Name: token_action_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.token_action_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tracks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracks (
    id integer NOT NULL,
    action_descriptor_plural character varying(255),
    completion_message text,
    deactivated_at timestamp with time zone,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    settings jsonb DEFAULT '{}'::jsonb,
    num_actions integer DEFAULT 0,
    num_people_enrolled integer DEFAULT 0,
    num_people_completed integer DEFAULT 0,
    completion_role_id bigint,
    action_descriptor character varying(255),
    access_controlled boolean DEFAULT false,
    group_id bigint
);


--
-- Name: COLUMN tracks.access_controlled; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.tracks.access_controlled IS 'Whether this track requires purchased access';


--
-- Name: tracks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tracks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tracks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tracks_id_seq OWNED BY public.tracks.id;


--
-- Name: user_affiliations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_affiliations (
    id integer NOT NULL,
    user_id bigint NOT NULL,
    role character varying(255),
    preposition character varying(255),
    org_name character varying(255),
    url character varying(255),
    is_active boolean DEFAULT true,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: user_affiliations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_affiliations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_affiliations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_affiliations_id_seq OWNED BY public.user_affiliations.id;


--
-- Name: user_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_connections (
    id integer NOT NULL,
    user_id bigint,
    other_user_id bigint,
    type character varying(255),
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: user_connections_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_connections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_connections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_connections_id_seq OWNED BY public.user_connections.id;


--
-- Name: user_external_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_external_data (
    id bigint NOT NULL,
    user_id bigint,
    type character varying(255),
    data jsonb,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: user_external_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_external_data_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_external_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_external_data_id_seq OWNED BY public.user_external_data.id;


--
-- Name: user_permission_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_permission_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_post_relevance_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_post_relevance_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_post_relevance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_post_relevance (
    id bigint DEFAULT nextval('public.user_post_relevance_seq'::regclass) NOT NULL,
    user_id bigint,
    post_id bigint,
    similarity real,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: user_scopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_scopes (
    user_id bigint NOT NULL,
    scope character varying(255) NOT NULL,
    expires_at timestamp with time zone,
    source_kind character varying(255) NOT NULL,
    source_id bigint NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: COLUMN user_scopes.expires_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_scopes.expires_at IS 'Earliest ends_at among sources, null means never expires';


--
-- Name: COLUMN user_scopes.source_kind; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_scopes.source_kind IS 'Type of source: grant or role';


--
-- Name: COLUMN user_scopes.source_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.user_scopes.source_id IS 'ID of the content_access grant or group_memberships_group_roles record';


--
-- Name: user_verification_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_verification_codes (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    code character varying(6) NOT NULL,
    created_at timestamp with time zone
);


--
-- Name: user_verification_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_verification_codes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_verification_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_verification_codes_id_seq OWNED BY public.user_verification_codes.id;


--
-- Name: users_groups_agreements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users_groups_agreements (
    id integer NOT NULL,
    group_id bigint NOT NULL,
    agreement_id bigint NOT NULL,
    user_id bigint NOT NULL,
    accepted boolean DEFAULT true,
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


--
-- Name: users_groups_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_groups_agreements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_groups_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_groups_agreements_id_seq OWNED BY public.users_groups_agreements.id;


--
-- Name: zapier_triggers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zapier_triggers (
    id integer NOT NULL,
    user_id bigint,
    is_active boolean DEFAULT true,
    type character varying(255) NOT NULL,
    target_url character varying(255) NOT NULL,
    created_at timestamp with time zone,
    updated_at timestamp with time zone,
    params jsonb
);


--
-- Name: zapier_triggers_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.zapier_triggers_groups (
    id integer NOT NULL,
    zapier_trigger_id bigint,
    group_id bigint
);


--
-- Name: zapier_triggers_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.zapier_triggers_groups_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: zapier_triggers_groups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.zapier_triggers_groups_id_seq OWNED BY public.zapier_triggers_groups.id;


--
-- Name: zapier_triggers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.zapier_triggers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: zapier_triggers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.zapier_triggers_id_seq OWNED BY public.zapier_triggers.id;


--
-- Name: activities id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities ALTER COLUMN id SET DEFAULT nextval('public.activity_id_seq'::regclass);


--
-- Name: activity_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_events ALTER COLUMN id SET DEFAULT nextval('public.activity_events_id_seq'::regclass);


--
-- Name: agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements ALTER COLUMN id SET DEFAULT nextval('public.agreements_id_seq'::regclass);


--
-- Name: blocked_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users ALTER COLUMN id SET DEFAULT nextval('public.blocked_users_id_seq'::regclass);


--
-- Name: collections_posts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections_posts ALTER COLUMN id SET DEFAULT nextval('public.collections_posts_id_seq'::regclass);


--
-- Name: comments_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments_tags ALTER COLUMN id SET DEFAULT nextval('public.comments_tags_id_seq'::regclass);


--
-- Name: content_access id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access ALTER COLUMN id SET DEFAULT nextval('public.content_access_id_seq'::regclass);


--
-- Name: cookie_consents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cookie_consents ALTER COLUMN id SET DEFAULT nextval('public.cookie_consents_id_seq'::regclass);


--
-- Name: devices id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices ALTER COLUMN id SET DEFAULT nextval('public.devices_id_seq'::regclass);


--
-- Name: drafts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts ALTER COLUMN id SET DEFAULT nextval('public.drafts_id_seq'::regclass);


--
-- Name: email_enabled_testers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_enabled_testers ALTER COLUMN id SET DEFAULT nextval('public.email_enabled_testers_id_seq'::regclass);


--
-- Name: event_invitations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_invitations ALTER COLUMN id SET DEFAULT nextval('public.event_invitations_id_seq'::regclass);


--
-- Name: event_responses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_responses ALTER COLUMN id SET DEFAULT nextval('public.event_responses_id_seq'::regclass);


--
-- Name: extensions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.extensions ALTER COLUMN id SET DEFAULT nextval('public.extensions_id_seq'::regclass);


--
-- Name: flagged_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.flagged_items ALTER COLUMN id SET DEFAULT nextval('public.flagged_items_id_seq'::regclass);


--
-- Name: funding_rounds id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funding_rounds ALTER COLUMN id SET DEFAULT nextval('public.funding_rounds_id_seq'::regclass);


--
-- Name: group_extensions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_extensions ALTER COLUMN id SET DEFAULT nextval('public.group_extensions_id_seq'::regclass);


--
-- Name: group_join_questions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions ALTER COLUMN id SET DEFAULT nextval('public.group_join_questions_id_seq'::regclass);


--
-- Name: group_join_questions_answers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers ALTER COLUMN id SET DEFAULT nextval('public.join_request_question_answers_id_seq'::regclass);


--
-- Name: group_memberships id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships ALTER COLUMN id SET DEFAULT nextval('public.group_memberships_id_seq'::regclass);


--
-- Name: group_memberships_group_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships_group_roles ALTER COLUMN id SET DEFAULT nextval('public.members_roles_id_seq'::regclass);


--
-- Name: group_relationship_invites id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites ALTER COLUMN id SET DEFAULT nextval('public.group_relationship_invites_id_seq'::regclass);


--
-- Name: group_relationships id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationships ALTER COLUMN id SET DEFAULT nextval('public.group_connections_id_seq'::regclass);


--
-- Name: group_roles_responsibilities id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_roles_responsibilities ALTER COLUMN id SET DEFAULT nextval('public.group_roles_responsibilities_id_seq'::regclass);


--
-- Name: group_to_group_join_questions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_questions ALTER COLUMN id SET DEFAULT nextval('public.group_to_group_join_questions_id_seq'::regclass);


--
-- Name: group_to_group_join_request_question_answers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_request_question_answers ALTER COLUMN id SET DEFAULT nextval('public.group_to_group_join_request_question_answers_id_seq'::regclass);


--
-- Name: group_view_pins id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_pins ALTER COLUMN id SET DEFAULT nextval('public.group_view_pins_id_seq'::regclass);


--
-- Name: group_views id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views ALTER COLUMN id SET DEFAULT nextval('public.group_views_id_seq'::regclass);


--
-- Name: group_views_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users ALTER COLUMN id SET DEFAULT nextval('public.group_views_users_id_seq'::regclass);


--
-- Name: groups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups ALTER COLUMN id SET DEFAULT nextval('public.groups_id_seq'::regclass);


--
-- Name: groups_agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_agreements ALTER COLUMN id SET DEFAULT nextval('public.groups_agreements_id_seq'::regclass);


--
-- Name: groups_posts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts ALTER COLUMN id SET DEFAULT nextval('public.groups_posts_id_seq'::regclass);


--
-- Name: groups_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_roles ALTER COLUMN id SET DEFAULT nextval('public.groups_roles_id_seq'::regclass);


--
-- Name: groups_suggested_skills id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_suggested_skills ALTER COLUMN id SET DEFAULT nextval('public.groups_suggested_skills_id_seq'::regclass);


--
-- Name: groups_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags ALTER COLUMN id SET DEFAULT nextval('public.communities_tags_id_seq'::regclass);


--
-- Name: invitation_sends id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_sends ALTER COLUMN id SET DEFAULT nextval('public.invitation_sends_id_seq'::regclass);


--
-- Name: group_invite_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invite_links ALTER COLUMN id SET DEFAULT nextval('public.group_invite_links_id_seq'::regclass);


--
-- Name: join_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests ALTER COLUMN id SET DEFAULT nextval('public.join_requests_id_seq'::regclass);


--
-- Name: knex_migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.knex_migrations ALTER COLUMN id SET DEFAULT nextval('public.knex_migrations_id_seq'::regclass);


--
-- Name: link_previews id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.link_previews ALTER COLUMN id SET DEFAULT nextval('public.link_previews_id_seq'::regclass);


--
-- Name: locations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations ALTER COLUMN id SET DEFAULT nextval('public.locations_id_seq'::regclass);


--
-- Name: moderation_actions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions ALTER COLUMN id SET DEFAULT nextval('public.moderation_actions_id_seq'::regclass);


--
-- Name: moderation_actions_agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_agreements ALTER COLUMN id SET DEFAULT nextval('public.moderation_actions_agreements_id_seq'::regclass);


--
-- Name: moderation_actions_platform_agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_platform_agreements ALTER COLUMN id SET DEFAULT nextval('public.moderation_actions_platform_agreements_id_seq'::regclass);


--
-- Name: notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications ALTER COLUMN id SET DEFAULT nextval('public.notifications_id_seq'::regclass);


--
-- Name: platform_agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_agreements ALTER COLUMN id SET DEFAULT nextval('public.platform_agreements_id_seq'::regclass);


--
-- Name: posts_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_tags ALTER COLUMN id SET DEFAULT nextval('public.posts_tags_id_seq'::regclass);


--
-- Name: posts_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users ALTER COLUMN id SET DEFAULT nextval('public.posts_users_id_seq'::regclass);


--
-- Name: project_contributions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_contributions ALTER COLUMN id SET DEFAULT nextval('public.project_contributions_id_seq'::regclass);


--
-- Name: project_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_roles ALTER COLUMN id SET DEFAULT nextval('public.project_roles_id_seq'::regclass);


--
-- Name: proposal_options id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_options ALTER COLUMN id SET DEFAULT nextval('public.proposal_options_id_seq'::regclass);


--
-- Name: proposal_votes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes ALTER COLUMN id SET DEFAULT nextval('public.proposal_votes_id_seq'::regclass);


--
-- Name: push_notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_notifications ALTER COLUMN id SET DEFAULT nextval('public.queued_pushes_id_seq'::regclass);


--
-- Name: questions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions ALTER COLUMN id SET DEFAULT nextval('public.questions_id_seq'::regclass);


--
-- Name: responsibilities id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.responsibilities ALTER COLUMN id SET DEFAULT nextval('public.responsibilities_id_seq'::regclass);


--
-- Name: saved_search_topics id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_search_topics ALTER COLUMN id SET DEFAULT nextval('public.saved_search_topics_id_seq'::regclass);


--
-- Name: saved_searches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches ALTER COLUMN id SET DEFAULT nextval('public.saved_searches_id_seq'::regclass);


--
-- Name: skills id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills ALTER COLUMN id SET DEFAULT nextval('public.skills_id_seq'::regclass);


--
-- Name: skills_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills_users ALTER COLUMN id SET DEFAULT nextval('public.skills_users_id_seq'::regclass);


--
-- Name: site_banners id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners ALTER COLUMN id SET DEFAULT nextval('public.site_banners_id_seq'::regclass);


--
-- Name: site_banners_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners_users ALTER COLUMN id SET DEFAULT nextval('public.site_banners_users_id_seq'::regclass);


--
-- Name: stripe_accounts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_accounts ALTER COLUMN id SET DEFAULT nextval('public.stripe_accounts_id_seq'::regclass);


--
-- Name: stripe_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs ALTER COLUMN id SET DEFAULT nextval('public.stripe_logs_id_seq'::regclass);


--
-- Name: stripe_products id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_products ALTER COLUMN id SET DEFAULT nextval('public.stripe_products_id_seq'::regclass);


--
-- Name: subscription_change_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events ALTER COLUMN id SET DEFAULT nextval('public.subscription_change_events_id_seq'::regclass);


--
-- Name: tag_follows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows ALTER COLUMN id SET DEFAULT nextval('public.followed_tags_id_seq'::regclass);


--
-- Name: tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tags ALTER COLUMN id SET DEFAULT nextval('public.tags_id_seq'::regclass);


--
-- Name: task_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_events ALTER COLUMN id SET DEFAULT nextval('public.task_events_id_seq'::regclass);


--
-- Name: task_statuses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_statuses ALTER COLUMN id SET DEFAULT nextval('public.task_statuses_id_seq'::regclass);


--
-- Name: tracks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracks ALTER COLUMN id SET DEFAULT nextval('public.tracks_id_seq'::regclass);


--
-- Name: user_affiliations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_affiliations ALTER COLUMN id SET DEFAULT nextval('public.user_affiliations_id_seq'::regclass);


--
-- Name: user_connections id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_connections ALTER COLUMN id SET DEFAULT nextval('public.user_connections_id_seq'::regclass);


--
-- Name: user_external_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_external_data ALTER COLUMN id SET DEFAULT nextval('public.user_external_data_id_seq'::regclass);


--
-- Name: user_verification_codes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_verification_codes ALTER COLUMN id SET DEFAULT nextval('public.user_verification_codes_id_seq'::regclass);


--
-- Name: users_groups_agreements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_groups_agreements ALTER COLUMN id SET DEFAULT nextval('public.users_groups_agreements_id_seq'::regclass);


--
-- Name: zapier_triggers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers ALTER COLUMN id SET DEFAULT nextval('public.zapier_triggers_id_seq'::regclass);


--
-- Name: zapier_triggers_groups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers_groups ALTER COLUMN id SET DEFAULT nextval('public.zapier_triggers_groups_id_seq'::regclass);


--
-- Name: users pk_users; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT pk_users PRIMARY KEY (id);


--
-- Name: user_profile_links user_profile_links_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profile_links
    ADD CONSTRAINT user_profile_links_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: search_index; Type: MATERIALIZED VIEW; Schema: public; Owner: -
--

CREATE MATERIALIZED VIEW public.search_index AS
 SELECT ('post-'::text || (p.id)::text) AS row_key,
    p.id AS post_id,
    NULL::bigint AS user_id,
    NULL::bigint AS comment_id,
    p.updated_at AS sort_ts,
    ((setweight(to_tsvector('english'::regconfig, p.name), 'B'::"char") || setweight(to_tsvector('english'::regconfig, COALESCE(p.description, ''::text)), 'C'::"char")) || setweight(to_tsvector('english'::regconfig, (u.name)::text), 'D'::"char")) AS document
   FROM (public.posts p
     JOIN public.users u ON ((u.id = p.user_id)))
  WHERE ((p.active = true) AND (u.active = true))
UNION
 SELECT ('user-'::text || (u.id)::text) AS row_key,
    NULL::bigint AS post_id,
    u.id AS user_id,
    NULL::bigint AS comment_id,
    COALESCE(( SELECT max(gm.created_at) AS max
           FROM public.group_memberships gm
          WHERE ((gm.user_id = u.id) AND (gm.active = true))), u.last_active_at, u.updated_at, u.created_at) AS sort_ts,
    (((setweight(to_tsvector('english'::regconfig, (u.name)::text), 'A'::"char") || setweight(to_tsvector('english'::regconfig, COALESCE(string_agg(replace((s.name)::text, '-'::text, ' '::text), ' '::text) FILTER (WHERE (su.type = 0)), ''::text)), 'C'::"char")) || setweight(to_tsvector('english'::regconfig, COALESCE(string_agg(replace((s.name)::text, '-'::text, ' '::text), ' '::text) FILTER (WHERE (su.type = 1)), ''::text)), 'D'::"char")) || setweight(to_tsvector('english'::regconfig, COALESCE(u.bio, ''::text)), 'C'::"char")) AS document
   FROM ((public.users u
     LEFT JOIN public.skills_users su ON ((u.id = su.user_id)))
     LEFT JOIN public.skills s ON ((su.skill_id = s.id)))
  WHERE (u.active = true)
  GROUP BY u.id
UNION
 SELECT ('comment-'::text || (c.id)::text) AS row_key,
    NULL::bigint AS post_id,
    NULL::bigint AS user_id,
    c.id AS comment_id,
    c.created_at AS sort_ts,
    (setweight(to_tsvector('english'::regconfig, c.text), 'C'::"char") || setweight(to_tsvector('english'::regconfig, (u.name)::text), 'D'::"char")) AS document
   FROM (public.comments c
     JOIN public.users u ON ((u.id = c.user_id)))
  WHERE ((c.active = true) AND (u.active = true))
  WITH NO DATA;


--
-- Name: activities activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activity_pkey PRIMARY KEY (id);


--
-- Name: activity_days activity_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_days
    ADD CONSTRAINT activity_days_pkey PRIMARY KEY (day, group_id, user_id);


--
-- Name: activity_events activity_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_events
    ADD CONSTRAINT activity_events_pkey PRIMARY KEY (id);


--
-- Name: metric_snapshots metric_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metric_snapshots
    ADD CONSTRAINT metric_snapshots_pkey PRIMARY KEY (group_id, metric, period, period_start, dimension);


--
-- Name: activity_daily_counts activity_daily_counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_daily_counts
    ADD CONSTRAINT activity_daily_counts_pkey PRIMARY KEY (day, group_id, event_type, post_type, platform, join_source, is_public);


--
-- Name: agreements agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agreements
    ADD CONSTRAINT agreements_pkey PRIMARY KEY (id);


--
-- Name: blocked_users blocked_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_pkey PRIMARY KEY (id);


--
-- Name: collections_posts collections_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections_posts
    ADD CONSTRAINT collections_posts_pkey PRIMARY KEY (id);


--
-- Name: comments_tags comments_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments_tags
    ADD CONSTRAINT comments_tags_pkey PRIMARY KEY (id);


--
-- Name: groups_tags communities_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags
    ADD CONSTRAINT communities_tags_pkey PRIMARY KEY (id);


--
-- Name: content_access content_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_pkey PRIMARY KEY (id);


--
-- Name: cookie_consents cookie_consents_consent_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cookie_consents
    ADD CONSTRAINT cookie_consents_consent_id_unique UNIQUE (consent_id);


--
-- Name: cookie_consents cookie_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cookie_consents
    ADD CONSTRAINT cookie_consents_pkey PRIMARY KEY (id);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: drafts drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_pkey PRIMARY KEY (id);


--
-- Name: email_enabled_testers email_enabled_testers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_enabled_testers
    ADD CONSTRAINT email_enabled_testers_pkey PRIMARY KEY (id);


--
-- Name: email_enabled_testers email_enabled_testers_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_enabled_testers
    ADD CONSTRAINT email_enabled_testers_user_id_unique UNIQUE (user_id);


--
-- Name: event_invitations event_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_invitations
    ADD CONSTRAINT event_invitations_pkey PRIMARY KEY (id);


--
-- Name: event_responses event_responses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_responses
    ADD CONSTRAINT event_responses_pkey PRIMARY KEY (id);


--
-- Name: event_responses event_responses_user_id_post_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_responses
    ADD CONSTRAINT event_responses_user_id_post_id_unique UNIQUE (user_id, post_id);


--
-- Name: extensions extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.extensions
    ADD CONSTRAINT extensions_pkey PRIMARY KEY (id);


--
-- Name: flagged_items flagged_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.flagged_items
    ADD CONSTRAINT flagged_items_pkey PRIMARY KEY (id);


--
-- Name: tag_follows followed_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT followed_tags_pkey PRIMARY KEY (id);


--
-- Name: funding_rounds funding_rounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funding_rounds
    ADD CONSTRAINT funding_rounds_pkey PRIMARY KEY (id);


--
-- Name: group_relationships group_connections_parent_group_id_child_group_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationships
    ADD CONSTRAINT group_connections_parent_group_id_child_group_id_unique UNIQUE (parent_group_id, child_group_id);


--
-- Name: group_relationships group_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationships
    ADD CONSTRAINT group_connections_pkey PRIMARY KEY (id);


--
-- Name: group_extensions group_extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_extensions
    ADD CONSTRAINT group_extensions_pkey PRIMARY KEY (id);


--
-- Name: group_join_questions group_join_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions
    ADD CONSTRAINT group_join_questions_pkey PRIMARY KEY (id);


--
-- Name: group_memberships group_memberships_group_id_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_group_id_user_id_unique UNIQUE (group_id, user_id);


--
-- Name: group_memberships group_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_pkey PRIMARY KEY (id);


--
-- Name: group_relationship_invites group_relationship_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_pkey PRIMARY KEY (id);


--
-- Name: group_roles_responsibilities group_roles_responsibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_roles_responsibilities
    ADD CONSTRAINT group_roles_responsibilities_pkey PRIMARY KEY (id);


--
-- Name: group_to_group_join_questions group_to_group_join_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_questions
    ADD CONSTRAINT group_to_group_join_questions_pkey PRIMARY KEY (id);


--
-- Name: group_to_group_join_request_question_answers group_to_group_join_request_question_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_request_question_answers
    ADD CONSTRAINT group_to_group_join_request_question_answers_pkey PRIMARY KEY (id);


--
-- Name: group_view_pins group_view_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_pins
    ADD CONSTRAINT group_view_pins_pkey PRIMARY KEY (id);


--
-- Name: group_view_pins group_view_pins_view_id_post_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_pins
    ADD CONSTRAINT group_view_pins_view_id_post_id_unique UNIQUE (view_id, post_id);


--
-- Name: group_views group_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views
    ADD CONSTRAINT group_views_pkey PRIMARY KEY (id);


--
-- Name: group_views_users group_views_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users
    ADD CONSTRAINT group_views_users_pkey PRIMARY KEY (id);


--
-- Name: group_views_users group_views_users_view_id_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users
    ADD CONSTRAINT group_views_users_view_id_user_id_unique UNIQUE (view_id, user_id);


--
-- Name: groups groups_access_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_access_code_unique UNIQUE (access_code);


--
-- Name: groups_agreements groups_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_agreements
    ADD CONSTRAINT groups_agreements_pkey PRIMARY KEY (id);


--
-- Name: groups groups_hylo_pro_stripe_customer_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_hylo_pro_stripe_customer_id_unique UNIQUE (hylo_pro_stripe_customer_id);


--
-- Name: groups groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_pkey PRIMARY KEY (id);


--
-- Name: groups_posts groups_posts_group_id_post_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts
    ADD CONSTRAINT groups_posts_group_id_post_id_unique UNIQUE (group_id, post_id);


--
-- Name: groups_roles groups_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_roles
    ADD CONSTRAINT groups_roles_pkey PRIMARY KEY (id);


--
-- Name: groups groups_slug_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_slug_unique UNIQUE (slug);


--
-- Name: groups_suggested_skills groups_suggested_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_suggested_skills
    ADD CONSTRAINT groups_suggested_skills_pkey PRIMARY KEY (id);


--
-- Name: groups_tags groups_tags_group_id_tag_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags
    ADD CONSTRAINT groups_tags_group_id_tag_id_unique UNIQUE (group_id, tag_id);


--
-- Name: invitation_sends invitation_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_sends
    ADD CONSTRAINT invitation_sends_pkey PRIMARY KEY (id);


--
-- Name: group_join_questions_answers join_request_question_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers
    ADD CONSTRAINT join_request_question_answers_pkey PRIMARY KEY (id);


--
-- Name: join_requests join_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_pkey PRIMARY KEY (id);


--
-- Name: knex_migrations knex_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.knex_migrations
    ADD CONSTRAINT knex_migrations_pkey PRIMARY KEY (id);


--
-- Name: link_previews link_previews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.link_previews
    ADD CONSTRAINT link_previews_pkey PRIMARY KEY (id);


--
-- Name: link_previews link_previews_url_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.link_previews
    ADD CONSTRAINT link_previews_url_unique UNIQUE (url);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: group_memberships_group_roles members_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships_group_roles
    ADD CONSTRAINT members_roles_pkey PRIMARY KEY (id);


--
-- Name: moderation_actions_agreements moderation_actions_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_agreements
    ADD CONSTRAINT moderation_actions_agreements_pkey PRIMARY KEY (id);


--
-- Name: moderation_actions moderation_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_pkey PRIMARY KEY (id);


--
-- Name: moderation_actions_platform_agreements moderation_actions_platform_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_platform_agreements
    ADD CONSTRAINT moderation_actions_platform_agreements_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: oidc_payloads oidc_payloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oidc_payloads
    ADD CONSTRAINT oidc_payloads_pkey PRIMARY KEY (id, type);


--
-- Name: comments pk_comment; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT pk_comment PRIMARY KEY (id);


--
-- Name: group_invite_links group_invite_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invite_links
    ADD CONSTRAINT group_invite_links_pkey PRIMARY KEY (id);


--
-- Name: group_invites pk_community_invite; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT pk_community_invite PRIMARY KEY (id);


--
-- Name: contributions pk_contributor; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contributions
    ADD CONSTRAINT pk_contributor PRIMARY KEY (id);


--
-- Name: linked_account pk_linked_account; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.linked_account
    ADD CONSTRAINT pk_linked_account PRIMARY KEY (id);


--
-- Name: media pk_media; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT pk_media PRIMARY KEY (id);


--
-- Name: posts pk_post; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT pk_post PRIMARY KEY (id);


--
-- Name: thanks pk_thank_you; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.thanks
    ADD CONSTRAINT pk_thank_you PRIMARY KEY (id);


--
-- Name: user_post_relevance pk_user_post_relevance; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_post_relevance
    ADD CONSTRAINT pk_user_post_relevance PRIMARY KEY (id);


--
-- Name: reactions pk_vote; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT pk_vote PRIMARY KEY (id);


--
-- Name: platform_agreements platform_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_agreements
    ADD CONSTRAINT platform_agreements_pkey PRIMARY KEY (id);


--
-- Name: groups_posts post_community_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts
    ADD CONSTRAINT post_community_pkey PRIMARY KEY (id);


--
-- Name: posts_tags posts_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_tags
    ADD CONSTRAINT posts_tags_pkey PRIMARY KEY (id);


--
-- Name: posts_users posts_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users
    ADD CONSTRAINT posts_users_pkey PRIMARY KEY (id);


--
-- Name: posts_users posts_users_post_id_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users
    ADD CONSTRAINT posts_users_post_id_user_id_unique UNIQUE (post_id, user_id);


--
-- Name: project_contributions project_contributions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_contributions
    ADD CONSTRAINT project_contributions_pkey PRIMARY KEY (id);


--
-- Name: project_roles project_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_roles
    ADD CONSTRAINT project_roles_pkey PRIMARY KEY (id);


--
-- Name: proposal_options proposal_options_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_options
    ADD CONSTRAINT proposal_options_pkey PRIMARY KEY (id);


--
-- Name: proposal_votes proposal_votes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes
    ADD CONSTRAINT proposal_votes_pkey PRIMARY KEY (id);


--
-- Name: questions questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions
    ADD CONSTRAINT questions_pkey PRIMARY KEY (id);


--
-- Name: push_notifications queued_pushes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_notifications
    ADD CONSTRAINT queued_pushes_pkey PRIMARY KEY (id);


--
-- Name: responsibilities responsibilities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.responsibilities
    ADD CONSTRAINT responsibilities_pkey PRIMARY KEY (id);


--
-- Name: saved_search_topics saved_search_topics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_search_topics
    ADD CONSTRAINT saved_search_topics_pkey PRIMARY KEY (id);


--
-- Name: saved_searches saved_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_pkey PRIMARY KEY (id);


--
-- Name: skills skills_name_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills
    ADD CONSTRAINT skills_name_unique UNIQUE (name);


--
-- Name: skills skills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills
    ADD CONSTRAINT skills_pkey PRIMARY KEY (id);


--
-- Name: skills_users skills_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills_users
    ADD CONSTRAINT skills_users_pkey PRIMARY KEY (id);


--
-- Name: skills_users skills_users_skill_id_user_id_type_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills_users
    ADD CONSTRAINT skills_users_skill_id_user_id_type_unique UNIQUE (skill_id, user_id, type);


--
-- Name: site_banners site_banners_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners
    ADD CONSTRAINT site_banners_pkey PRIMARY KEY (id);


--
-- Name: site_banners_users site_banners_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners_users
    ADD CONSTRAINT site_banners_users_pkey PRIMARY KEY (id);


--
-- Name: site_banners_users site_banners_users_site_banner_id_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners_users
    ADD CONSTRAINT site_banners_users_site_banner_id_user_id_unique UNIQUE (site_banner_id, user_id);


--
-- Name: stripe_accounts stripe_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_accounts
    ADD CONSTRAINT stripe_accounts_pkey PRIMARY KEY (id);


--
-- Name: stripe_logs stripe_logs_log_type_external_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs
    ADD CONSTRAINT stripe_logs_log_type_external_id_unique UNIQUE (log_type, external_id);


--
-- Name: stripe_logs stripe_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs
    ADD CONSTRAINT stripe_logs_pkey PRIMARY KEY (id);


--
-- Name: stripe_products stripe_products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_products
    ADD CONSTRAINT stripe_products_pkey PRIMARY KEY (id);


--
-- Name: stripe_webhook_processed_events stripe_webhook_processed_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_webhook_processed_events
    ADD CONSTRAINT stripe_webhook_processed_events_pkey PRIMARY KEY (stripe_event_id);


--
-- Name: subscription_change_events subscription_change_events_correlation_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_correlation_id_unique UNIQUE (correlation_id);


--
-- Name: subscription_change_events subscription_change_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_pkey PRIMARY KEY (id);


--
-- Name: tag_follows tag_follows_group_id_tag_id_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT tag_follows_group_id_tag_id_user_id_unique UNIQUE (group_id, tag_id, user_id);


--
-- Name: tags tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT tags_pkey PRIMARY KEY (id);


--
-- Name: task_events task_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_events
    ADD CONSTRAINT task_events_pkey PRIMARY KEY (id);


--
-- Name: task_statuses task_statuses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_statuses
    ADD CONSTRAINT task_statuses_pkey PRIMARY KEY (id);


--
-- Name: tracks tracks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracks
    ADD CONSTRAINT tracks_pkey PRIMARY KEY (id);


--
-- Name: comments_tags unique_comments_tags; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments_tags
    ADD CONSTRAINT unique_comments_tags UNIQUE (comment_id, tag_id);


--
-- Name: users unique_email; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT unique_email UNIQUE (email);


--
-- Name: tags unique_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tags
    ADD CONSTRAINT unique_name UNIQUE (name);


--
-- Name: posts_tags unique_posts_tags; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_tags
    ADD CONSTRAINT unique_posts_tags UNIQUE (post_id, tag_id);


--
-- Name: proposal_votes unique_proposal_vote_per_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes
    ADD CONSTRAINT unique_proposal_vote_per_user UNIQUE (option_id, user_id);


--
-- Name: contributions uq_no_multiple_contributor_2; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contributions
    ADD CONSTRAINT uq_no_multiple_contributor_2 UNIQUE (post_id, user_id);


--
-- Name: thanks uq_no_multiple_thankyous_2; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.thanks
    ADD CONSTRAINT uq_no_multiple_thankyous_2 UNIQUE (comment_id, user_id, thanked_by_id);


--
-- Name: group_invites uq_no_multiple_tokens; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT uq_no_multiple_tokens UNIQUE (token);


--
-- Name: user_affiliations user_affiliations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_affiliations
    ADD CONSTRAINT user_affiliations_pkey PRIMARY KEY (id);


--
-- Name: user_connections user_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_connections
    ADD CONSTRAINT user_connections_pkey PRIMARY KEY (id);


--
-- Name: user_external_data user_external_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_external_data
    ADD CONSTRAINT user_external_data_pkey PRIMARY KEY (id);


--
-- Name: user_post_relevance user_id_post_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_post_relevance
    ADD CONSTRAINT user_id_post_id_unique UNIQUE (user_id, post_id);


--
-- Name: user_scopes user_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_scopes
    ADD CONSTRAINT user_scopes_pkey PRIMARY KEY (user_id, scope);


--
-- Name: user_verification_codes user_verification_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_verification_codes
    ADD CONSTRAINT user_verification_codes_pkey PRIMARY KEY (id);


--
-- Name: users_groups_agreements users_groups_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_groups_agreements
    ADD CONSTRAINT users_groups_agreements_pkey PRIMARY KEY (id);


--
-- Name: zapier_triggers_groups zapier_triggers_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers_groups
    ADD CONSTRAINT zapier_triggers_groups_pkey PRIMARY KEY (id);


--
-- Name: zapier_triggers zapier_triggers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers
    ADD CONSTRAINT zapier_triggers_pkey PRIMARY KEY (id);


--
-- Name: activity_days_user_id_day_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_days_user_id_day_index ON public.activity_days USING btree (user_id, day);


--
-- Name: activity_events_dedupe_index; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX activity_events_dedupe_index ON public.activity_events USING btree (event_type, object_id, user_id, group_id, occurred_at);


--
-- Name: activity_events_group_id_occurred_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_events_group_id_occurred_at_index ON public.activity_events USING btree (group_id, occurred_at);


--
-- Name: activity_events_occurred_at_event_type_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_events_occurred_at_event_type_index ON public.activity_events USING btree (occurred_at, event_type);


--
-- Name: activity_events_user_id_occurred_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_events_user_id_occurred_at_index ON public.activity_events USING btree (user_id, occurred_at);


--
-- Name: blocked_users_blocked_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX blocked_users_blocked_user_id_index ON public.blocked_users USING btree (blocked_user_id);


--
-- Name: blocked_users_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX blocked_users_user_id_index ON public.blocked_users USING btree (user_id);


--
-- Name: content_access_access_type_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_access_type_index ON public.content_access USING btree (access_type);


--
-- Name: content_access_granted_by_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_granted_by_group_id_index ON public.content_access USING btree (granted_by_group_id);


--
-- Name: content_access_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_group_id_index ON public.content_access USING btree (group_id);


--
-- Name: content_access_group_role_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_group_role_id_index ON public.content_access USING btree (group_role_id);


--
-- Name: content_access_product_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_product_id_index ON public.content_access USING btree (product_id);


--
-- Name: content_access_status_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_status_index ON public.content_access USING btree (status);


--
-- Name: content_access_stripe_session_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_stripe_session_id_index ON public.content_access USING btree (stripe_session_id);


--
-- Name: content_access_stripe_subscription_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_stripe_subscription_id_index ON public.content_access USING btree (stripe_subscription_id) WHERE (stripe_subscription_id IS NOT NULL);


--
-- Name: content_access_track_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_track_id_index ON public.content_access USING btree (track_id);


--
-- Name: content_access_user_id_status_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_access_user_id_status_index ON public.content_access USING btree (user_id, status);


--
-- Name: cookie_consents_consent_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cookie_consents_consent_id_index ON public.cookie_consents USING btree (consent_id);


--
-- Name: cookie_consents_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cookie_consents_user_id_index ON public.cookie_consents USING btree (user_id);


--
-- Name: drafts_comment_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX drafts_comment_unique ON public.drafts USING btree (user_id, post_id) WHERE ((type)::text = 'comment'::text);


--
-- Name: drafts_edit_post_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX drafts_edit_post_unique ON public.drafts USING btree (user_id, post_id) WHERE (((type)::text = 'post'::text) AND (is_edit = true));


--
-- Name: drafts_message_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX drafts_message_unique ON public.drafts USING btree (user_id, message_thread_id) WHERE ((type)::text = 'message'::text);


--
-- Name: drafts_new_post_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX drafts_new_post_unique ON public.drafts USING btree (user_id, group_id, COALESCE(topic_id, ('-1'::integer)::bigint), COALESCE(post_type, 'discussion'::character varying)) WHERE (((type)::text = 'post'::text) AND (is_edit = false) AND (post_id IS NULL));


--
-- Name: drafts_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX drafts_user_id_index ON public.drafts USING btree (user_id);


--
-- Name: email_enabled_testers_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_enabled_testers_user_id_index ON public.email_enabled_testers USING btree (user_id);


--
-- Name: funding_rounds_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX funding_rounds_group_id_index ON public.funding_rounds USING btree (group_id);


--
-- Name: group_extensions_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_extensions_group_id_index ON public.group_extensions USING btree (group_id);


--
-- Name: group_invite_links_access_code_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX group_invite_links_access_code_unique ON public.group_invite_links USING btree (lower((access_code)::text));


--
-- Name: group_invite_links_group_id_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_invite_links_group_id_active ON public.group_invite_links USING btree (group_id) WHERE (deleted_at IS NULL);


--
-- Name: group_invite_links_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_invite_links_group_id_index ON public.group_invite_links USING btree (group_id);


--
-- Name: group_invites_email_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_invites_email_index ON public.group_invites USING btree (email);


--
-- Name: group_invites_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_invites_group_id_index ON public.group_invites USING btree (group_id);


--
-- Name: group_join_questions_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_join_questions_group_id_index ON public.group_join_questions USING btree (group_id);


--
-- Name: group_memberships_group_roles_user_id_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_memberships_group_roles_user_id_group_id_index ON public.group_memberships_group_roles USING btree (user_id, group_id);


--
-- Name: group_memberships_user_id_active_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_memberships_user_id_active_index ON public.group_memberships USING btree (user_id, active);


--
-- Name: group_memberships_group_invite_link_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_memberships_group_invite_link_id_index ON public.group_memberships USING btree (group_invite_link_id) WHERE (group_invite_link_id IS NOT NULL);


--
-- Name: group_relationship_invites_from_group_id_to_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_relationship_invites_from_group_id_to_group_id_index ON public.group_relationship_invites USING btree (from_group_id, to_group_id);


--
-- Name: group_relationships_child_group_id_active_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_relationships_child_group_id_active_index ON public.group_relationships USING btree (child_group_id, active);


--
-- Name: group_relationships_parent_group_id_active_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_relationships_parent_group_id_active_index ON public.group_relationships USING btree (parent_group_id, active);


--
-- Name: group_relationships_type_active_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_relationships_type_active_index ON public.group_relationships USING btree (relationship_type, active);


--
-- Name: group_roles_responsibilities_group_role_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_roles_responsibilities_group_role_id_index ON public.group_roles_responsibilities USING btree (group_role_id);


--
-- Name: group_roles_responsibilities_responsibility_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_roles_responsibilities_responsibility_id_index ON public.group_roles_responsibilities USING btree (responsibility_id);


--
-- Name: group_to_group_join_questions_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_to_group_join_questions_group_id_index ON public.group_to_group_join_questions USING btree (group_id);


--
-- Name: group_to_group_join_request_question_answers_join_request_id_in; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_to_group_join_request_question_answers_join_request_id_in ON public.group_to_group_join_request_question_answers USING btree (join_request_id);


--
-- Name: groups_posts_task_status_id_task_position_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_posts_task_status_id_task_position_index ON public.groups_posts USING btree (task_status_id, task_position);


--
-- Name: groups_roles_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_roles_group_id_index ON public.groups_roles USING btree (group_id);


--
-- Name: groups_roles_one_all_members_role; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX groups_roles_one_all_members_role ON public.groups_roles USING btree (group_id) WHERE ((type)::text = 'all_members'::text);


--
-- Name: groups_suggested_skills_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_suggested_skills_group_id_index ON public.groups_suggested_skills USING btree (group_id);


--
-- Name: groups_tags_group_id_visibility_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_tags_group_id_visibility_index ON public.groups_tags USING btree (group_id, visibility);


--
-- Name: groups_visibility_active_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_visibility_active_index ON public.groups USING btree (visibility, active);


--
-- Name: groups_type_status_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX groups_type_status_index ON public.groups USING btree (type, status);


--
-- Name: idx_collections_posts_view_post; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_collections_posts_view_post ON public.collections_posts USING btree (view_id, post_id) WHERE (view_id IS NOT NULL);


--
-- Name: idx_fts_search; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fts_search ON public.search_index USING gin (document);


--
-- Name: idx_group_view_pins_post_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_group_view_pins_post_id ON public.group_view_pins USING btree (post_id);


--
-- Name: idx_group_views_group_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_group_views_group_order ON public.group_views USING btree (group_id, "order");


--
-- Name: idx_groups_funding_round_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_groups_funding_round_id ON public.groups USING btree (funding_round_id);


--
-- Name: idx_groups_parent_id_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_groups_parent_id_type ON public.groups USING btree (parent_id, type);


--
-- Name: idx_collections_posts_view_id_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_collections_posts_view_id_order ON public.collections_posts USING btree (view_id, "order");


--
-- Name: idx_gvu_user_id_view_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gvu_user_id_view_id ON public.group_views_users USING btree (user_id, view_id) INCLUDE (new_post_count, last_read_post_id);


--
-- Name: idx_gvu_updated_at_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gvu_updated_at_unread ON public.group_views_users USING btree (updated_at) WHERE (new_post_count > 0);


--
-- Name: moderation_actions_comment_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX moderation_actions_comment_id_index ON public.moderation_actions USING btree (comment_id) WHERE (comment_id IS NOT NULL);


--
-- Name: moderation_actions_staff_queue_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX moderation_actions_staff_queue_index ON public.moderation_actions USING btree (status, created_at) WHERE ((queue)::text = 'staff'::text);


--
-- Name: posts_notice_bucket_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX posts_notice_bucket_key ON public.posts USING btree (((notice_data ->> 'bucketKey'::text))) WHERE ((notice_data ->> 'bucketKey'::text) IS NOT NULL);



--
-- Name: idx_groups_track_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_groups_track_id ON public.groups USING btree (track_id);


--
-- Name: idx_gvu_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gvu_user_id ON public.group_views_users USING btree (user_id);


--
-- Name: idx_reactions_emoji_full; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reactions_emoji_full ON public.reactions USING btree (emoji_base);


--
-- Name: idx_reactions_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reactions_entity_id ON public.reactions USING btree (entity_id);


--
-- Name: idx_reactions_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reactions_entity_type ON public.reactions USING btree (entity_type);


--
-- Name: idx_search_index_comment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_search_index_comment_id ON public.search_index USING btree (comment_id) WHERE (comment_id IS NOT NULL);


--
-- Name: idx_search_index_post_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_search_index_post_id ON public.search_index USING btree (post_id) WHERE (post_id IS NOT NULL);


--
-- Name: idx_search_index_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_search_index_unique ON public.search_index USING btree (row_key);


--
-- Name: idx_search_index_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_search_index_user_id ON public.search_index USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: idx_tracks_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracks_group_id ON public.tracks USING btree (group_id);


--
-- Name: invitation_sends_group_id_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_sends_group_id_created_at_index ON public.invitation_sends USING btree (group_id, created_at);


--
-- Name: invitation_sends_user_id_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invitation_sends_user_id_created_at_index ON public.invitation_sends USING btree (user_id, created_at);


--
-- Name: ix_comment_post_2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_comment_post_2 ON public.comments USING btree (post_id);


--
-- Name: ix_comment_user_1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_comment_user_1 ON public.comments USING btree (user_id);


--
-- Name: ix_community_invite_invited_by_3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_community_invite_invited_by_3 ON public.group_invites USING btree (invited_by_id);


--
-- Name: ix_community_invite_used_by_2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_community_invite_used_by_2 ON public.group_invites USING btree (used_by_id);


--
-- Name: ix_contributor_post_1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_contributor_post_1 ON public.contributions USING btree (post_id);


--
-- Name: ix_contributor_user_2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_contributor_user_2 ON public.contributions USING btree (user_id);


--
-- Name: ix_linked_account_user_4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_linked_account_user_4 ON public.linked_account USING btree (user_id);


--
-- Name: ix_media_post_1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_media_post_1 ON public.media USING btree (post_id);


--
-- Name: ix_post_creator_11; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_post_creator_11 ON public.posts USING btree (user_id);


--
-- Name: ix_thank_you_comment_1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_thank_you_comment_1 ON public.thanks USING btree (comment_id);


--
-- Name: ix_thank_you_thanked_by_3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_thank_you_thanked_by_3 ON public.thanks USING btree (thanked_by_id);


--
-- Name: ix_thank_you_user_2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_thank_you_user_2 ON public.thanks USING btree (user_id);


--
-- Name: ix_vote_user_13; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_vote_user_13 ON public.reactions USING btree (user_id);


--
-- Name: join_request_question_answers_join_request_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX join_request_question_answers_join_request_id_index ON public.group_join_questions_answers USING btree (join_request_id);


--
-- Name: location_center_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX location_center_idx ON public.locations USING gist (center);


--
-- Name: notifications_pk_medium_0; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_pk_medium_0 ON public.notifications USING btree (id) WHERE (medium = 0);


--
-- Name: posts_proposal_outcome_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_proposal_outcome_index ON public.posts USING btree (proposal_outcome);


--
-- Name: posts_proposal_status_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_proposal_status_index ON public.posts USING btree (proposal_status);


--
-- Name: public_posts_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX public_posts_idx ON public.posts USING btree (is_public);


--
-- Name: posts_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_created_at_index ON public.posts USING btree (created_at);


--
-- Name: saved_search_topics_saved_search_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_search_topics_saved_search_id_index ON public.saved_search_topics USING btree (saved_search_id);


--
-- Name: saved_searches_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX saved_searches_user_id_index ON public.saved_searches USING btree (user_id);


--
-- Name: stripe_logs_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stripe_logs_created_at_index ON public.stripe_logs USING btree (created_at);


--
-- Name: stripe_logs_group_id_alert_type_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stripe_logs_group_id_alert_type_index ON public.stripe_logs USING btree (group_id, alert_type);


--
-- Name: stripe_logs_group_id_log_type_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stripe_logs_group_id_log_type_index ON public.stripe_logs USING btree (group_id, log_type);


--
-- Name: stripe_products_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stripe_products_group_id_index ON public.stripe_products USING btree (group_id);


--
-- Name: stripe_products_stripe_product_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stripe_products_stripe_product_id_index ON public.stripe_products USING btree (stripe_product_id);


--
-- Name: subscription_change_events_status_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscription_change_events_status_index ON public.subscription_change_events USING btree (status);


--
-- Name: subscription_change_events_stripe_subscription_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscription_change_events_stripe_subscription_id_index ON public.subscription_change_events USING btree (stripe_subscription_id);


--
-- Name: subscription_change_events_user_id_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscription_change_events_user_id_group_id_index ON public.subscription_change_events USING btree (user_id, group_id);


--
-- Name: task_events_group_id_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_events_group_id_created_at_index ON public.task_events USING btree (group_id, created_at);


--
-- Name: task_events_post_id_created_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_events_post_id_created_at_index ON public.task_events USING btree (post_id, created_at);


--
-- Name: task_statuses_group_id_order_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX task_statuses_group_id_order_index ON public.task_statuses USING btree (group_id, "order");


--
-- Name: user_connections_other_user_id_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_connections_other_user_id_user_id_index ON public.user_connections USING btree (other_user_id, user_id);


--
-- Name: user_connections_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_connections_user_id_index ON public.user_connections USING btree (user_id);


--
-- Name: user_scopes_expires_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_scopes_expires_at_index ON public.user_scopes USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: user_scopes_source_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_scopes_source_index ON public.user_scopes USING btree (source_kind, source_id);


--
-- Name: user_scopes_user_id_scope_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_scopes_user_id_scope_index ON public.user_scopes USING btree (user_id, scope);


--
-- Name: user_verification_codes_email_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_verification_codes_email_index ON public.user_verification_codes USING btree (email);


--
-- Name: zapier_triggers_groups_zapier_trigger_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX zapier_triggers_groups_zapier_trigger_id_index ON public.zapier_triggers_groups USING btree (zapier_trigger_id);


--
-- Name: content_access content_access_user_scopes_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_access_user_scopes_delete AFTER DELETE ON public.content_access FOR EACH ROW EXECUTE FUNCTION public.compute_user_scopes_from_content_access();


--
-- Name: content_access content_access_user_scopes_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER content_access_user_scopes_sync AFTER INSERT OR UPDATE ON public.content_access FOR EACH ROW EXECUTE FUNCTION public.compute_user_scopes_from_content_access();


--
-- Name: group_memberships_group_roles group_role_assignment_user_scopes_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER group_role_assignment_user_scopes_delete AFTER DELETE ON public.group_memberships_group_roles FOR EACH ROW EXECUTE FUNCTION public.compute_user_scopes_from_role();


--
-- Name: group_memberships_group_roles group_role_assignment_user_scopes_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER group_role_assignment_user_scopes_sync AFTER INSERT OR UPDATE ON public.group_memberships_group_roles FOR EACH ROW EXECUTE FUNCTION public.compute_user_scopes_from_role();


--
-- Name: activities activities_contribution_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_contribution_id_foreign FOREIGN KEY (contribution_id) REFERENCES public.contributions(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activities_funding_round_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_funding_round_id_foreign FOREIGN KEY (funding_round_id) REFERENCES public.funding_rounds(id);


--
-- Name: activities activities_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activities_other_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_other_group_id_foreign FOREIGN KEY (other_group_id) REFERENCES public.groups(id);


--
-- Name: activities activities_parent_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_parent_comment_id_foreign FOREIGN KEY (parent_comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activities_project_contribution_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_project_contribution_id_foreign FOREIGN KEY (project_contribution_id) REFERENCES public.project_contributions(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activities_track_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activities_track_id_foreign FOREIGN KEY (track_id) REFERENCES public.tracks(id);


--
-- Name: activities activity_actor_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activity_actor_id_foreign FOREIGN KEY (actor_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activity_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activity_comment_id_foreign FOREIGN KEY (comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activity_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activity_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: activities activity_reader_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activities
    ADD CONSTRAINT activity_reader_id_foreign FOREIGN KEY (reader_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: blocked_users blocked_users_blocked_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_blocked_user_id_foreign FOREIGN KEY (blocked_user_id) REFERENCES public.users(id);


--
-- Name: blocked_users blocked_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_users
    ADD CONSTRAINT blocked_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: collections_posts collections_posts_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections_posts
    ADD CONSTRAINT collections_posts_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: collections_posts collections_posts_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections_posts
    ADD CONSTRAINT collections_posts_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: collections_posts collections_posts_view_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections_posts
    ADD CONSTRAINT collections_posts_view_id_foreign FOREIGN KEY (view_id) REFERENCES public.group_views(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments comments_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_comment_id_foreign FOREIGN KEY (comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments_tags comments_tags_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments_tags
    ADD CONSTRAINT comments_tags_comment_id_foreign FOREIGN KEY (comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments_tags comments_tags_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments_tags
    ADD CONSTRAINT comments_tags_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_tags communities_tags_owner_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags
    ADD CONSTRAINT communities_tags_owner_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_tags communities_tags_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags
    ADD CONSTRAINT communities_tags_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_invites community_invite_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT community_invite_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_invites community_invites_expired_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT community_invites_expired_by_id_foreign FOREIGN KEY (expired_by_id) REFERENCES public.users(id);


--
-- Name: content_access content_access_granted_by_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_granted_by_group_id_foreign FOREIGN KEY (granted_by_group_id) REFERENCES public.groups(id);


--
-- Name: content_access content_access_granted_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_granted_by_id_foreign FOREIGN KEY (granted_by_id) REFERENCES public.users(id);


--
-- Name: content_access content_access_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: content_access content_access_group_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_group_role_id_foreign FOREIGN KEY (group_role_id) REFERENCES public.groups_roles(id);


--
-- Name: content_access content_access_product_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_product_id_foreign FOREIGN KEY (product_id) REFERENCES public.stripe_products(id);


--
-- Name: content_access content_access_track_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_track_id_foreign FOREIGN KEY (track_id) REFERENCES public.tracks(id);


--
-- Name: content_access content_access_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_access
    ADD CONSTRAINT content_access_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: cookie_consents cookie_consents_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cookie_consents
    ADD CONSTRAINT cookie_consents_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: devices devices_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: drafts drafts_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: drafts drafts_message_thread_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_message_thread_id_foreign FOREIGN KEY (message_thread_id) REFERENCES public.posts(id);


--
-- Name: drafts drafts_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id);


--
-- Name: drafts drafts_topic_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_topic_id_foreign FOREIGN KEY (topic_id) REFERENCES public.tags(id);


--
-- Name: drafts drafts_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.drafts
    ADD CONSTRAINT drafts_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: email_enabled_testers email_enabled_testers_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_enabled_testers
    ADD CONSTRAINT email_enabled_testers_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: event_invitations event_invitations_event_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_invitations
    ADD CONSTRAINT event_invitations_event_id_foreign FOREIGN KEY (event_id) REFERENCES public.posts(id);


--
-- Name: event_invitations event_invitations_inviter_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_invitations
    ADD CONSTRAINT event_invitations_inviter_id_foreign FOREIGN KEY (inviter_id) REFERENCES public.users(id);


--
-- Name: event_invitations event_invitations_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_invitations
    ADD CONSTRAINT event_invitations_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: event_responses event_responses_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_responses
    ADD CONSTRAINT event_responses_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: event_responses event_responses_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_responses
    ADD CONSTRAINT event_responses_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments fk_comment_deactivated_by_01; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT fk_comment_deactivated_by_01 FOREIGN KEY (deactivated_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments fk_comment_post_2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT fk_comment_post_2 FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: comments fk_comment_user_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT fk_comment_user_1 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_invites fk_community_invite_invited_by_3; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT fk_community_invite_invited_by_3 FOREIGN KEY (invited_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_invites fk_community_invite_used_by_2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT fk_community_invite_used_by_2 FOREIGN KEY (used_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: contributions fk_contributor_post_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contributions
    ADD CONSTRAINT fk_contributor_post_1 FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: contributions fk_contributor_user_2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contributions
    ADD CONSTRAINT fk_contributor_user_2 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: linked_account fk_linked_account_user_4; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.linked_account
    ADD CONSTRAINT fk_linked_account_user_4 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: media fk_media_post_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT fk_media_post_1 FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_posts fk_post_community_post_01; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts
    ADD CONSTRAINT fk_post_community_post_01 FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts fk_post_creator_11; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT fk_post_creator_11 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts fk_post_deactivated_by_01; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT fk_post_deactivated_by_01 FOREIGN KEY (deactivated_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: thanks fk_thank_you_comment_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.thanks
    ADD CONSTRAINT fk_thank_you_comment_1 FOREIGN KEY (comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: thanks fk_thank_you_thanked_by_3; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.thanks
    ADD CONSTRAINT fk_thank_you_thanked_by_3 FOREIGN KEY (thanked_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: thanks fk_thank_you_user_2; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.thanks
    ADD CONSTRAINT fk_thank_you_user_2 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_post_relevance fk_upr_post_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_post_relevance
    ADD CONSTRAINT fk_upr_post_1 FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_post_relevance fk_upr_user_1; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_post_relevance
    ADD CONSTRAINT fk_upr_user_1 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: reactions fk_vote_user_13; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reactions
    ADD CONSTRAINT fk_vote_user_13 FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: flagged_items flagged_items_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.flagged_items
    ADD CONSTRAINT flagged_items_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: tag_follows followed_tags_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT followed_tags_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: tag_follows followed_tags_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT followed_tags_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: funding_rounds funding_rounds_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.funding_rounds
    ADD CONSTRAINT funding_rounds_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_relationships group_connections_child_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationships
    ADD CONSTRAINT group_connections_child_group_id_foreign FOREIGN KEY (child_group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_relationships group_connections_parent_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationships
    ADD CONSTRAINT group_connections_parent_group_id_foreign FOREIGN KEY (parent_group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_extensions group_extensions_extension_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_extensions
    ADD CONSTRAINT group_extensions_extension_id_foreign FOREIGN KEY (extension_id) REFERENCES public.extensions(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_extensions group_extensions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_extensions
    ADD CONSTRAINT group_extensions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: group_invite_links group_invite_links_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invite_links
    ADD CONSTRAINT group_invite_links_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: group_invite_links group_invite_links_created_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invite_links
    ADD CONSTRAINT group_invite_links_created_by_id_foreign FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: group_invite_links group_invite_links_deleted_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invite_links
    ADD CONSTRAINT group_invite_links_deleted_by_id_foreign FOREIGN KEY (deleted_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: group_invites group_invites_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT group_invites_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_invites group_invites_group_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT group_invites_group_role_id_foreign FOREIGN KEY (group_role_id) REFERENCES public.groups_roles(id);


--
-- Name: group_join_questions_answers group_join_questions_answers_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers
    ADD CONSTRAINT group_join_questions_answers_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_join_questions_answers group_join_questions_answers_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers
    ADD CONSTRAINT group_join_questions_answers_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_join_questions group_join_questions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions
    ADD CONSTRAINT group_join_questions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: group_join_questions group_join_questions_question_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions
    ADD CONSTRAINT group_join_questions_question_id_foreign FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: group_memberships group_memberships_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_memberships group_memberships_project_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_project_role_id_foreign FOREIGN KEY (project_role_id) REFERENCES public.project_roles(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_memberships group_memberships_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: group_memberships group_memberships_group_invite_link_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships
    ADD CONSTRAINT group_memberships_group_invite_link_id_foreign FOREIGN KEY (group_invite_link_id) REFERENCES public.group_invite_links(id) ON DELETE SET NULL;


--
-- Name: group_relationship_invites group_relationship_invites_canceled_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_canceled_by_id_foreign FOREIGN KEY (canceled_by_id) REFERENCES public.users(id);


--
-- Name: group_relationship_invites group_relationship_invites_created_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_created_by_id_foreign FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: group_relationship_invites group_relationship_invites_from_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_from_group_id_foreign FOREIGN KEY (from_group_id) REFERENCES public.groups(id);


--
-- Name: group_relationship_invites group_relationship_invites_processed_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_processed_by_id_foreign FOREIGN KEY (processed_by_id) REFERENCES public.users(id);


--
-- Name: group_relationship_invites group_relationship_invites_to_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_relationship_invites
    ADD CONSTRAINT group_relationship_invites_to_group_id_foreign FOREIGN KEY (to_group_id) REFERENCES public.groups(id);


--
-- Name: group_roles_responsibilities group_roles_responsibilities_group_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_roles_responsibilities
    ADD CONSTRAINT group_roles_responsibilities_group_role_id_foreign FOREIGN KEY (group_role_id) REFERENCES public.groups_roles(id);


--
-- Name: group_roles_responsibilities group_roles_responsibilities_responsibility_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_roles_responsibilities
    ADD CONSTRAINT group_roles_responsibilities_responsibility_id_foreign FOREIGN KEY (responsibility_id) REFERENCES public.responsibilities(id);


--
-- Name: group_to_group_join_questions group_to_group_join_questions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_questions
    ADD CONSTRAINT group_to_group_join_questions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: group_to_group_join_questions group_to_group_join_questions_question_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_questions
    ADD CONSTRAINT group_to_group_join_questions_question_id_foreign FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: group_to_group_join_request_question_answers group_to_group_join_request_question_answers_join_request_id_fo; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_request_question_answers
    ADD CONSTRAINT group_to_group_join_request_question_answers_join_request_id_fo FOREIGN KEY (join_request_id) REFERENCES public.group_relationship_invites(id);


--
-- Name: group_to_group_join_request_question_answers group_to_group_join_request_question_answers_question_id_foreig; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_to_group_join_request_question_answers
    ADD CONSTRAINT group_to_group_join_request_question_answers_question_id_foreig FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: group_view_pins group_view_pins_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_pins
    ADD CONSTRAINT group_view_pins_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_view_pins group_view_pins_view_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_pins
    ADD CONSTRAINT group_view_pins_view_id_foreign FOREIGN KEY (view_id) REFERENCES public.group_views(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views group_views_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views
    ADD CONSTRAINT group_views_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views group_views_linked_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views
    ADD CONSTRAINT group_views_linked_group_id_foreign FOREIGN KEY (linked_group_id) REFERENCES public.groups(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views group_views_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views
    ADD CONSTRAINT group_views_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views group_views_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views
    ADD CONSTRAINT group_views_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views_users group_views_users_last_read_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users
    ADD CONSTRAINT group_views_users_last_read_post_id_foreign FOREIGN KEY (last_read_post_id) REFERENCES public.posts(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views_users group_views_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users
    ADD CONSTRAINT group_views_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_views_users group_views_users_view_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_views_users
    ADD CONSTRAINT group_views_users_view_id_foreign FOREIGN KEY (view_id) REFERENCES public.group_views(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_agreements groups_agreements_agreement_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_agreements
    ADD CONSTRAINT groups_agreements_agreement_id_foreign FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_agreements groups_agreements_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_agreements
    ADD CONSTRAINT groups_agreements_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_created_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_created_by_id_foreign FOREIGN KEY (created_by_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_funding_round_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_funding_round_id_foreign FOREIGN KEY (funding_round_id) REFERENCES public.funding_rounds(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_location_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_location_id_foreign FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_parent_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_parent_id_foreign FOREIGN KEY (parent_id) REFERENCES public.groups(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_posts groups_posts_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts
    ADD CONSTRAINT groups_posts_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups_posts groups_posts_task_status_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_posts
    ADD CONSTRAINT groups_posts_task_status_id_foreign FOREIGN KEY (task_status_id) REFERENCES public.task_statuses(id) ON DELETE SET NULL;


--
-- Name: groups_roles groups_roles_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_roles
    ADD CONSTRAINT groups_roles_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_stripe_account_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_stripe_account_id_foreign FOREIGN KEY (stripe_account_id) REFERENCES public.stripe_accounts(id);


--
-- Name: groups_suggested_skills groups_suggested_skills_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_suggested_skills
    ADD CONSTRAINT groups_suggested_skills_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: groups_suggested_skills groups_suggested_skills_skill_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_suggested_skills
    ADD CONSTRAINT groups_suggested_skills_skill_id_foreign FOREIGN KEY (skill_id) REFERENCES public.skills(id);


--
-- Name: groups_tags groups_tags_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups_tags
    ADD CONSTRAINT groups_tags_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: groups groups_track_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_track_id_foreign FOREIGN KEY (track_id) REFERENCES public.tracks(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: invitation_sends invitation_sends_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_sends
    ADD CONSTRAINT invitation_sends_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: invitation_sends invitation_sends_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation_sends
    ADD CONSTRAINT invitation_sends_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: group_join_questions_answers join_request_question_answers_join_request_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers
    ADD CONSTRAINT join_request_question_answers_join_request_id_foreign FOREIGN KEY (join_request_id) REFERENCES public.join_requests(id);


--
-- Name: group_join_questions_answers join_request_question_answers_question_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_join_questions_answers
    ADD CONSTRAINT join_request_question_answers_question_id_foreign FOREIGN KEY (question_id) REFERENCES public.questions(id);


--
-- Name: join_requests join_requests_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: join_requests join_requests_processed_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_processed_by_id_foreign FOREIGN KEY (processed_by_id) REFERENCES public.users(id);


--
-- Name: join_requests join_requests_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.join_requests
    ADD CONSTRAINT join_requests_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: media media_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_comment_id_foreign FOREIGN KEY (comment_id) REFERENCES public.comments(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_memberships_group_roles members_roles_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships_group_roles
    ADD CONSTRAINT members_roles_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_memberships_group_roles members_roles_group_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships_group_roles
    ADD CONSTRAINT members_roles_group_role_id_foreign FOREIGN KEY (group_role_id) REFERENCES public.groups_roles(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: group_memberships_group_roles members_roles_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_memberships_group_roles
    ADD CONSTRAINT members_roles_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: moderation_actions_agreements moderation_actions_agreements_agreement_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_agreements
    ADD CONSTRAINT moderation_actions_agreements_agreement_id_foreign FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: moderation_actions_agreements moderation_actions_agreements_moderation_action_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_agreements
    ADD CONSTRAINT moderation_actions_agreements_moderation_action_id_foreign FOREIGN KEY (moderation_action_id) REFERENCES public.moderation_actions(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: moderation_actions moderation_actions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: moderation_actions_platform_agreements moderation_actions_platform_agreements_moderation_action_id_for; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_platform_agreements
    ADD CONSTRAINT moderation_actions_platform_agreements_moderation_action_id_for FOREIGN KEY (moderation_action_id) REFERENCES public.moderation_actions(id);


--
-- Name: moderation_actions_platform_agreements moderation_actions_platform_agreements_platform_agreement_id_fo; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions_platform_agreements
    ADD CONSTRAINT moderation_actions_platform_agreements_platform_agreement_id_fo FOREIGN KEY (platform_agreement_id) REFERENCES public.platform_agreements(id);


--
-- Name: moderation_actions moderation_actions_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id);


--
-- Name: moderation_actions moderation_actions_reporter_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_reporter_id_foreign FOREIGN KEY (reporter_id) REFERENCES public.users(id);


--
-- Name: moderation_actions moderation_actions_comment_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_comment_id_foreign FOREIGN KEY (comment_id) REFERENCES public.comments(id) ON DELETE CASCADE;


--
-- Name: moderation_actions moderation_actions_message_thread_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_message_thread_id_foreign FOREIGN KEY (message_thread_id) REFERENCES public.posts(id) ON DELETE SET NULL;


--
-- Name: moderation_actions moderation_actions_reported_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_reported_user_id_foreign FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: moderation_actions moderation_actions_resolved_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.moderation_actions
    ADD CONSTRAINT moderation_actions_resolved_by_id_foreign FOREIGN KEY (resolved_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_activity_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_activity_id_foreign FOREIGN KEY (activity_id) REFERENCES public.activities(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: notifications notifications_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: posts post_link_preview_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT post_link_preview_id_foreign FOREIGN KEY (link_preview_id) REFERENCES public.link_previews(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts post_parent_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT post_parent_post_id_foreign FOREIGN KEY (parent_post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_about_users posts_about_users_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_about_users
    ADD CONSTRAINT posts_about_users_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_about_users posts_about_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_about_users
    ADD CONSTRAINT posts_about_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts posts_location_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_location_id_foreign FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_tags posts_tags_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_tags
    ADD CONSTRAINT posts_tags_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_tags posts_tags_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_tags
    ADD CONSTRAINT posts_tags_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_users posts_users_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users
    ADD CONSTRAINT posts_users_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_users posts_users_project_role_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users
    ADD CONSTRAINT posts_users_project_role_id_foreign FOREIGN KEY (project_role_id) REFERENCES public.project_roles(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: posts_users posts_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts_users
    ADD CONSTRAINT posts_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: project_contributions project_contributions_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_contributions
    ADD CONSTRAINT project_contributions_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: project_contributions project_contributions_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_contributions
    ADD CONSTRAINT project_contributions_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: project_roles project_roles_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project_roles
    ADD CONSTRAINT project_roles_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: proposal_options proposal_options_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_options
    ADD CONSTRAINT proposal_options_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: proposal_votes proposal_votes_option_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes
    ADD CONSTRAINT proposal_votes_option_id_foreign FOREIGN KEY (option_id) REFERENCES public.proposal_options(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: proposal_votes proposal_votes_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes
    ADD CONSTRAINT proposal_votes_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: proposal_votes proposal_votes_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.proposal_votes
    ADD CONSTRAINT proposal_votes_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: push_notifications push_notifications_device_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_notifications
    ADD CONSTRAINT push_notifications_device_id_foreign FOREIGN KEY (device_id) REFERENCES public.devices(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: push_notifications push_notifications_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_notifications
    ADD CONSTRAINT push_notifications_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: responsibilities responsibilities_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.responsibilities
    ADD CONSTRAINT responsibilities_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id);


--
-- Name: saved_search_topics saved_search_topics_saved_search_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_search_topics
    ADD CONSTRAINT saved_search_topics_saved_search_id_foreign FOREIGN KEY (saved_search_id) REFERENCES public.saved_searches(id);


--
-- Name: saved_search_topics saved_search_topics_tag_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_search_topics
    ADD CONSTRAINT saved_search_topics_tag_id_foreign FOREIGN KEY (tag_id) REFERENCES public.tags(id);


--
-- Name: saved_searches saved_searches_last_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_last_post_id_foreign FOREIGN KEY (last_post_id) REFERENCES public.posts(id);


--
-- Name: saved_searches saved_searches_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: skills_users skills_users_skill_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills_users
    ADD CONSTRAINT skills_users_skill_id_foreign FOREIGN KEY (skill_id) REFERENCES public.skills(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: skills_users skills_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.skills_users
    ADD CONSTRAINT skills_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: site_banners site_banners_created_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners
    ADD CONSTRAINT site_banners_created_by_id_foreign FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: site_banners_users site_banners_users_site_banner_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners_users
    ADD CONSTRAINT site_banners_users_site_banner_id_foreign FOREIGN KEY (site_banner_id) REFERENCES public.site_banners(id) ON DELETE CASCADE;


--
-- Name: site_banners_users site_banners_users_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_banners_users
    ADD CONSTRAINT site_banners_users_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: stripe_logs stripe_logs_content_access_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs
    ADD CONSTRAINT stripe_logs_content_access_id_foreign FOREIGN KEY (content_access_id) REFERENCES public.content_access(id) ON DELETE SET NULL;


--
-- Name: stripe_logs stripe_logs_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs
    ADD CONSTRAINT stripe_logs_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE SET NULL;


--
-- Name: stripe_logs stripe_logs_stripe_account_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_logs
    ADD CONSTRAINT stripe_logs_stripe_account_id_foreign FOREIGN KEY (stripe_account_id) REFERENCES public.stripe_accounts(id) ON DELETE SET NULL;


--
-- Name: stripe_products stripe_products_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_products
    ADD CONSTRAINT stripe_products_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: stripe_products stripe_products_track_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_products
    ADD CONSTRAINT stripe_products_track_id_foreign FOREIGN KEY (track_id) REFERENCES public.tracks(id);


--
-- Name: subscription_change_events subscription_change_events_from_product_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_from_product_id_foreign FOREIGN KEY (from_product_id) REFERENCES public.stripe_products(id) ON DELETE SET NULL;


--
-- Name: subscription_change_events subscription_change_events_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: subscription_change_events subscription_change_events_to_product_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_to_product_id_foreign FOREIGN KEY (to_product_id) REFERENCES public.stripe_products(id) ON DELETE SET NULL;


--
-- Name: subscription_change_events subscription_change_events_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_change_events
    ADD CONSTRAINT subscription_change_events_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: tag_follows tag_follows_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT tag_follows_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: tag_follows tag_follows_last_read_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tag_follows
    ADD CONSTRAINT tag_follows_last_read_post_id_foreign FOREIGN KEY (last_read_post_id) REFERENCES public.posts(id);


--
-- Name: task_events task_events_actor_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_events
    ADD CONSTRAINT task_events_actor_id_foreign FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: task_events task_events_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_events
    ADD CONSTRAINT task_events_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: task_events task_events_post_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_events
    ADD CONSTRAINT task_events_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: task_statuses task_statuses_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_statuses
    ADD CONSTRAINT task_statuses_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: tracks tracks_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracks
    ADD CONSTRAINT tracks_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_affiliations user_affiliations_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_affiliations
    ADD CONSTRAINT user_affiliations_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: user_connections user_connections_other_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_connections
    ADD CONSTRAINT user_connections_other_user_id_foreign FOREIGN KEY (other_user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_connections user_connections_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_connections
    ADD CONSTRAINT user_connections_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_external_data user_external_data_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_external_data
    ADD CONSTRAINT user_external_data_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: user_scopes user_scopes_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_scopes
    ADD CONSTRAINT user_scopes_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: users_groups_agreements users_groups_agreements_agreement_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_groups_agreements
    ADD CONSTRAINT users_groups_agreements_agreement_id_foreign FOREIGN KEY (agreement_id) REFERENCES public.agreements(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: users_groups_agreements users_groups_agreements_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_groups_agreements
    ADD CONSTRAINT users_groups_agreements_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: users_groups_agreements users_groups_agreements_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users_groups_agreements
    ADD CONSTRAINT users_groups_agreements_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: users users_location_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_location_id_foreign FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;


--
-- Name: zapier_triggers_groups zapier_triggers_groups_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers_groups
    ADD CONSTRAINT zapier_triggers_groups_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: zapier_triggers_groups zapier_triggers_groups_zapier_trigger_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers_groups
    ADD CONSTRAINT zapier_triggers_groups_zapier_trigger_id_foreign FOREIGN KEY (zapier_trigger_id) REFERENCES public.zapier_triggers(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: zapier_triggers zapier_triggers_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.zapier_triggers
    ADD CONSTRAINT zapier_triggers_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: hylo_pro_subscriptions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hylo_pro_subscriptions ALTER COLUMN id SET DEFAULT nextval('public.hylo_pro_subscriptions_id_seq'::regclass);


--
-- Name: hylo_pro_subscriptions hylo_pro_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hylo_pro_subscriptions
    ADD CONSTRAINT hylo_pro_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: hylo_pro_subscriptions hylo_pro_subscriptions_stripe_subscription_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hylo_pro_subscriptions
    ADD CONSTRAINT hylo_pro_subscriptions_stripe_subscription_id_unique UNIQUE (stripe_subscription_id);


--
-- Name: hylo_pro_subscriptions_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hylo_pro_subscriptions_group_id_index ON public.hylo_pro_subscriptions USING btree (group_id);


--
-- Name: hylo_pro_subscriptions_stripe_customer_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hylo_pro_subscriptions_stripe_customer_id_index ON public.hylo_pro_subscriptions USING btree (stripe_customer_id);


--
-- Name: hylo_pro_subscriptions hylo_pro_subscriptions_granted_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hylo_pro_subscriptions
    ADD CONSTRAINT hylo_pro_subscriptions_granted_by_id_foreign FOREIGN KEY (granted_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: hylo_pro_subscriptions hylo_pro_subscriptions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hylo_pro_subscriptions
    ADD CONSTRAINT hylo_pro_subscriptions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Analytics tables added after this dump. The test database loads this file
-- instead of running migrations, so account deletion can clear these rows.
--

ALTER TABLE public.activity_events ADD COLUMN post_id bigint;

CREATE INDEX activity_events_post_id_index ON public.activity_events USING btree (post_id);

ALTER TABLE public.metric_snapshots ADD COLUMN definition_version integer DEFAULT 1 NOT NULL;

ALTER TABLE public.users ADD COLUMN analytics_anonymous_id text;

CREATE UNIQUE INDEX users_analytics_anonymous_id_index ON public.users USING btree (analytics_anonymous_id) WHERE (analytics_anonymous_id IS NOT NULL);

CREATE TABLE public.anonymous_events (
    id bigint NOT NULL,
    anonymous_id text NOT NULL,
    event_type text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    platform text,
    properties jsonb,
    user_id bigint,
    linked_at timestamp with time zone
);

CREATE SEQUENCE public.anonymous_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.anonymous_events_id_seq OWNED BY public.anonymous_events.id;

ALTER TABLE ONLY public.anonymous_events ALTER COLUMN id SET DEFAULT nextval('public.anonymous_events_id_seq'::regclass);

ALTER TABLE ONLY public.anonymous_events
    ADD CONSTRAINT anonymous_events_pkey PRIMARY KEY (id);

CREATE INDEX anonymous_events_anonymous_id_occurred_at_index ON public.anonymous_events USING btree (anonymous_id, occurred_at);

CREATE TABLE public.user_day_activity (
    day date NOT NULL,
    group_id bigint NOT NULL,
    user_id bigint NOT NULL,
    posts integer DEFAULT 0 NOT NULL,
    comments integer DEFAULT 0 NOT NULL,
    reactions integer DEFAULT 0 NOT NULL,
    rsvps integer DEFAULT 0 NOT NULL,
    votes integer DEFAULT 0 NOT NULL,
    project_joins integer DEFAULT 0 NOT NULL,
    invites_sent integer DEFAULT 0 NOT NULL,
    connections integer DEFAULT 0 NOT NULL,
    received_connections integer DEFAULT 0 NOT NULL,
    connections_beyond_reaction integer DEFAULT 0 NOT NULL,
    received_beyond_reaction integer DEFAULT 0 NOT NULL,
    coordinating integer DEFAULT 0 NOT NULL,
    received_coordinating integer DEFAULT 0 NOT NULL
);

ALTER TABLE ONLY public.user_day_activity
    ADD CONSTRAINT user_day_activity_pkey PRIMARY KEY (day, group_id, user_id);

CREATE INDEX user_day_activity_user_id_day_index ON public.user_day_activity USING btree (user_id, day);

CREATE INDEX user_day_activity_group_id_day_index ON public.user_day_activity USING btree (group_id, day);

CREATE TABLE public.user_milestones (
    user_id bigint NOT NULL,
    milestone text NOT NULL,
    group_id bigint DEFAULT 0 NOT NULL,
    occurred_on date NOT NULL
);

ALTER TABLE ONLY public.user_milestones
    ADD CONSTRAINT user_milestones_pkey PRIMARY KEY (user_id, milestone, group_id);

CREATE INDEX user_milestones_milestone_occurred_on_index ON public.user_milestones USING btree (milestone, occurred_on);

CREATE TABLE public.group_activity_weeks (
    group_id bigint NOT NULL,
    week_start date NOT NULL,
    voices_28d integer DEFAULT 0 NOT NULL,
    connections_28d integer DEFAULT 0 NOT NULL
);

ALTER TABLE ONLY public.group_activity_weeks
    ADD CONSTRAINT group_activity_weeks_pkey PRIMARY KEY (group_id, week_start);

CREATE TABLE public.post_outcomes (
    post_id bigint NOT NULL,
    group_id bigint NOT NULL,
    author_id bigint NOT NULL,
    post_type text,
    created_at timestamp with time zone NOT NULL,
    is_first_post boolean DEFAULT false NOT NULL,
    author_newcomer boolean DEFAULT false NOT NULL,
    first_response_hours numeric(12,2),
    first_comment_hours numeric(12,2),
    responder_count integer DEFAULT 0 NOT NULL,
    chat_reply_24h boolean DEFAULT false NOT NULL,
    event_start timestamp with time zone,
    other_rsvps integer DEFAULT 0 NOT NULL,
    proposal_status text,
    voting_end timestamp with time zone,
    voter_count integer DEFAULT 0 NOT NULL,
    project_self_joins integer DEFAULT 0 NOT NULL,
    project_author_adds integer DEFAULT 0 NOT NULL,
    group_was_live boolean DEFAULT false NOT NULL,
    refreshed_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY public.post_outcomes
    ADD CONSTRAINT post_outcomes_pkey PRIMARY KEY (post_id, group_id);

CREATE INDEX post_outcomes_created_at_index ON public.post_outcomes USING btree (created_at);

CREATE INDEX post_outcomes_group_id_created_at_index ON public.post_outcomes USING btree (group_id, created_at);

CREATE TABLE public.retention_cache (
    cache_key text NOT NULL,
    result jsonb NOT NULL,
    computed_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY public.retention_cache
    ADD CONSTRAINT retention_cache_pkey PRIMARY KEY (cache_key);

--
-- Name: open_collective_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.open_collective_orders ALTER COLUMN id SET DEFAULT nextval('public.open_collective_orders_id_seq'::regclass);


--
-- Name: support_intents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_intents ALTER COLUMN id SET DEFAULT nextval('public.support_intents_id_seq'::regclass);


--
-- Name: supporter_grants id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants ALTER COLUMN id SET DEFAULT nextval('public.supporter_grants_id_seq'::regclass);


--
-- Name: supporter_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_links ALTER COLUMN id SET DEFAULT nextval('public.supporter_links_id_seq'::regclass);


--
-- Name: open_collective_orders open_collective_orders_oc_order_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.open_collective_orders
    ADD CONSTRAINT open_collective_orders_oc_order_id_unique UNIQUE (oc_order_id);


--
-- Name: open_collective_orders open_collective_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.open_collective_orders
    ADD CONSTRAINT open_collective_orders_pkey PRIMARY KEY (id);


--
-- Name: support_intents support_intents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_intents
    ADD CONSTRAINT support_intents_pkey PRIMARY KEY (id);


--
-- Name: support_intents support_intents_token_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_intents
    ADD CONSTRAINT support_intents_token_unique UNIQUE (token);


--
-- Name: supporter_grants supporter_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants
    ADD CONSTRAINT supporter_grants_pkey PRIMARY KEY (id);


--
-- Name: supporter_links supporter_links_oc_account_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_links
    ADD CONSTRAINT supporter_links_oc_account_id_unique UNIQUE (oc_account_id);


--
-- Name: supporter_links supporter_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_links
    ADD CONSTRAINT supporter_links_pkey PRIMARY KEY (id);


--
-- Name: open_collective_orders_attributed_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX open_collective_orders_attributed_group_id_index ON public.open_collective_orders USING btree (attributed_group_id);


--
-- Name: open_collective_orders_oc_account_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX open_collective_orders_oc_account_id_index ON public.open_collective_orders USING btree (oc_account_id);


--
-- Name: support_intents_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX support_intents_user_id_index ON public.support_intents USING btree (user_id);


--
-- Name: supporter_grants_group_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX supporter_grants_group_id_index ON public.supporter_grants USING btree (group_id);


--
-- Name: supporter_grants_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX supporter_grants_user_id_index ON public.supporter_grants USING btree (user_id);


--
-- Name: supporter_links_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX supporter_links_user_id_index ON public.supporter_links USING btree (user_id);


--
-- Name: open_collective_orders open_collective_orders_attributed_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.open_collective_orders
    ADD CONSTRAINT open_collective_orders_attributed_by_id_foreign FOREIGN KEY (attributed_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: open_collective_orders open_collective_orders_attributed_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.open_collective_orders
    ADD CONSTRAINT open_collective_orders_attributed_group_id_foreign FOREIGN KEY (attributed_group_id) REFERENCES public.groups(id) ON DELETE SET NULL;


--
-- Name: support_intents support_intents_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_intents
    ADD CONSTRAINT support_intents_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE SET NULL;


--
-- Name: support_intents support_intents_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.support_intents
    ADD CONSTRAINT support_intents_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: supporter_grants supporter_grants_granted_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants
    ADD CONSTRAINT supporter_grants_granted_by_id_foreign FOREIGN KEY (granted_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: supporter_grants supporter_grants_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants
    ADD CONSTRAINT supporter_grants_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: supporter_grants supporter_grants_revoked_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants
    ADD CONSTRAINT supporter_grants_revoked_by_id_foreign FOREIGN KEY (revoked_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: supporter_grants supporter_grants_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_grants
    ADD CONSTRAINT supporter_grants_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: supporter_links supporter_links_user_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supporter_links
    ADD CONSTRAINT supporter_links_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

--
-- Name: usage_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usage_events (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    meter character varying(32) NOT NULL,
    quantity bigint NOT NULL,
    feature character varying(48) NOT NULL,
    user_id bigint,
    reference character varying(128),
    cost_usd numeric(14,6),
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

COMMENT ON COLUMN public.usage_events.quantity IS 'In the unit of the meter; negative when something is given back, such as a deleted file';

COMMENT ON COLUMN public.usage_events.feature IS 'What used it, such as group_assistant or designed_views';

COMMENT ON COLUMN public.usage_events.reference IS 'Unique per meter when set, so the same event is never counted twice';

COMMENT ON COLUMN public.usage_events.cost_usd IS 'Estimated cost to Hylo, when known';

CREATE SEQUENCE public.usage_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usage_events_id_seq OWNED BY public.usage_events.id;

ALTER TABLE ONLY public.usage_events ALTER COLUMN id SET DEFAULT nextval('public.usage_events_id_seq'::regclass);

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_meter_reference_unique UNIQUE (meter, reference);

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_pkey PRIMARY KEY (id);

CREATE INDEX usage_events_group_id_meter_occurred_at_index ON public.usage_events USING btree (group_id, meter, occurred_at);

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.usage_events
    ADD CONSTRAINT usage_events_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: usage_totals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usage_totals (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    meter character varying(32) NOT NULL,
    period date NOT NULL,
    quantity bigint DEFAULT '0'::bigint NOT NULL,
    notified_percent integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.usage_totals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usage_totals_id_seq OWNED BY public.usage_totals.id;

ALTER TABLE ONLY public.usage_totals ALTER COLUMN id SET DEFAULT nextval('public.usage_totals_id_seq'::regclass);

ALTER TABLE ONLY public.usage_totals
    ADD CONSTRAINT usage_totals_group_id_meter_period_unique UNIQUE (group_id, meter, period);

ALTER TABLE ONLY public.usage_totals
    ADD CONSTRAINT usage_totals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.usage_totals
    ADD CONSTRAINT usage_totals_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: usage_allowance_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usage_allowance_grants (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    meter character varying(32) NOT NULL,
    quantity bigint NOT NULL,
    period date,
    granted_by_id bigint,
    note text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

COMMENT ON COLUMN public.usage_allowance_grants.period IS 'The one period this adds to, or null for every period';

CREATE SEQUENCE public.usage_allowance_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.usage_allowance_grants_id_seq OWNED BY public.usage_allowance_grants.id;

ALTER TABLE ONLY public.usage_allowance_grants ALTER COLUMN id SET DEFAULT nextval('public.usage_allowance_grants_id_seq'::regclass);

ALTER TABLE ONLY public.usage_allowance_grants
    ADD CONSTRAINT usage_allowance_grants_pkey PRIMARY KEY (id);

CREATE INDEX usage_allowance_grants_group_id_meter_index ON public.usage_allowance_grants USING btree (group_id, meter);

ALTER TABLE ONLY public.usage_allowance_grants
    ADD CONSTRAINT usage_allowance_grants_granted_by_id_foreign FOREIGN KEY (granted_by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.usage_allowance_grants
    ADD CONSTRAINT usage_allowance_grants_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: live_rooms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.live_rooms (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    post_id bigint,
    name character varying(80) NOT NULL,
    mode character varying(16) DEFAULT 'video'::character varying NOT NULL,
    speakers character varying(16) DEFAULT 'open'::character varying NOT NULL,
    topic text DEFAULT ''::text NOT NULL,
    provider character varying(32) DEFAULT 'cloudflare'::character varying NOT NULL,
    provider_meeting_id character varying(128),
    created_by_id bigint,
    active boolean DEFAULT true NOT NULL,
    ended_at timestamp with time zone,
    still_key character varying(255),
    still_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

COMMENT ON COLUMN public.live_rooms.mode IS '''video'' or ''audio''';

COMMENT ON COLUMN public.live_rooms.speakers IS '''open'' or ''stage''';

CREATE SEQUENCE public.live_rooms_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.live_rooms_id_seq OWNED BY public.live_rooms.id;

ALTER TABLE ONLY public.live_rooms ALTER COLUMN id SET DEFAULT nextval('public.live_rooms_id_seq'::regclass);

ALTER TABLE ONLY public.live_rooms
    ADD CONSTRAINT live_rooms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.live_rooms
    ADD CONSTRAINT live_rooms_post_id_unique UNIQUE (post_id);

CREATE INDEX live_rooms_group_id_active_index ON public.live_rooms USING btree (group_id, active);

ALTER TABLE ONLY public.live_rooms
    ADD CONSTRAINT live_rooms_created_by_id_foreign FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.live_rooms
    ADD CONSTRAINT live_rooms_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.live_rooms
    ADD CONSTRAINT live_rooms_post_id_foreign FOREIGN KEY (post_id) REFERENCES public.posts(id) ON DELETE CASCADE;


--
-- Name: live_room_recordings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.live_room_recordings (
    id bigint NOT NULL,
    room_id bigint NOT NULL,
    group_id bigint NOT NULL,
    provider_recording_id character varying(128) NOT NULL,
    status character varying(16) DEFAULT 'recording'::character varying NOT NULL,
    storage_key text,
    mimetype character varying(64),
    file_size bigint,
    duration_seconds integer,
    started_by_id bigint,
    started_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    stopped_at timestamp with time zone,
    error text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.live_room_recordings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.live_room_recordings_id_seq OWNED BY public.live_room_recordings.id;

ALTER TABLE ONLY public.live_room_recordings ALTER COLUMN id SET DEFAULT nextval('public.live_room_recordings_id_seq'::regclass);

ALTER TABLE ONLY public.live_room_recordings
    ADD CONSTRAINT live_room_recordings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.live_room_recordings
    ADD CONSTRAINT live_room_recordings_provider_recording_id_unique UNIQUE (provider_recording_id);

CREATE INDEX live_room_recordings_group_id_status_index ON public.live_room_recordings USING btree (group_id, status);

CREATE INDEX live_room_recordings_room_id_status_index ON public.live_room_recordings USING btree (room_id, status);

ALTER TABLE ONLY public.live_room_recordings
    ADD CONSTRAINT live_room_recordings_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.live_room_recordings
    ADD CONSTRAINT live_room_recordings_room_id_foreign FOREIGN KEY (room_id) REFERENCES public.live_rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.live_room_recordings
    ADD CONSTRAINT live_room_recordings_started_by_id_foreign FOREIGN KEY (started_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: live_room_transcripts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.live_room_transcripts (
    id bigint NOT NULL,
    room_id bigint NOT NULL,
    group_id bigint NOT NULL,
    provider_session_id character varying(128) NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    lines jsonb DEFAULT '[]'::jsonb NOT NULL,
    line_count integer DEFAULT 0 NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE SEQUENCE public.live_room_transcripts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.live_room_transcripts_id_seq OWNED BY public.live_room_transcripts.id;

ALTER TABLE ONLY public.live_room_transcripts ALTER COLUMN id SET DEFAULT nextval('public.live_room_transcripts_id_seq'::regclass);

ALTER TABLE ONLY public.live_room_transcripts
    ADD CONSTRAINT live_room_transcripts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.live_room_transcripts
    ADD CONSTRAINT live_room_transcripts_provider_session_id_unique UNIQUE (provider_session_id);

CREATE INDEX live_room_transcripts_group_id_started_at_index ON public.live_room_transcripts USING btree (group_id, started_at);

ALTER TABLE ONLY public.live_room_transcripts
    ADD CONSTRAINT live_room_transcripts_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.live_room_transcripts
    ADD CONSTRAINT live_room_transcripts_room_id_foreign FOREIGN KEY (room_id) REFERENCES public.live_rooms(id) ON DELETE CASCADE;


--
-- Name: live_room_previews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.live_room_previews (
    id bigint NOT NULL,
    room_id bigint NOT NULL,
    user_id bigint NOT NULL,
    started_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE SEQUENCE public.live_room_previews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.live_room_previews_id_seq OWNED BY public.live_room_previews.id;

ALTER TABLE ONLY public.live_room_previews ALTER COLUMN id SET DEFAULT nextval('public.live_room_previews_id_seq'::regclass);

ALTER TABLE ONLY public.live_room_previews
    ADD CONSTRAINT live_room_previews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.live_room_previews
    ADD CONSTRAINT live_room_previews_room_id_user_id_unique UNIQUE (room_id, user_id);

CREATE INDEX live_room_previews_room_id_expires_at_index ON public.live_room_previews USING btree (room_id, expires_at);

ALTER TABLE ONLY public.live_room_previews
    ADD CONSTRAINT live_room_previews_room_id_foreign FOREIGN KEY (room_id) REFERENCES public.live_rooms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.live_room_previews
    ADD CONSTRAINT live_room_previews_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: group_view_design_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_design_sessions ALTER COLUMN id SET DEFAULT nextval('public.group_view_design_sessions_id_seq'::regclass);


--
-- Name: group_view_design_sessions group_view_design_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_design_sessions
    ADD CONSTRAINT group_view_design_sessions_pkey PRIMARY KEY (id);


--
-- Name: group_view_design_sessions_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX group_view_design_sessions_unique ON public.group_view_design_sessions USING btree (group_id, COALESCE(view_id, (0)::bigint));


--
-- Name: group_view_design_sessions_view_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX group_view_design_sessions_view_id_index ON public.group_view_design_sessions USING btree (view_id);


--
-- Name: group_view_design_sessions group_view_design_sessions_group_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_design_sessions
    ADD CONSTRAINT group_view_design_sessions_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;


--
-- Name: group_view_design_sessions group_view_design_sessions_updated_by_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_design_sessions
    ADD CONSTRAINT group_view_design_sessions_updated_by_id_foreign FOREIGN KEY (updated_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: group_view_design_sessions group_view_design_sessions_view_id_foreign; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_view_design_sessions
    ADD CONSTRAINT group_view_design_sessions_view_id_foreign FOREIGN KEY (view_id) REFERENCES public.group_views(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict tUF07NWBIyBoffLToE0SeitR4QkNiJF7GirKbknzPG6fJr35GuUbD46h1N7i2kX


--
-- Name: group_assistant_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_assistant_messages (
    id bigint NOT NULL,
    group_id bigint NOT NULL,
    author_type character varying(16) NOT NULL,
    user_id bigint,
    text text DEFAULT ''::text NOT NULL,
    parts jsonb DEFAULT '[]'::jsonb NOT NULL,
    posts_read integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    member_refs jsonb DEFAULT '[]'::jsonb NOT NULL
);

CREATE SEQUENCE public.group_assistant_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.group_assistant_messages_id_seq OWNED BY public.group_assistant_messages.id;

ALTER TABLE ONLY public.group_assistant_messages ALTER COLUMN id SET DEFAULT nextval('public.group_assistant_messages_id_seq'::regclass);

ALTER TABLE ONLY public.group_assistant_messages
    ADD CONSTRAINT group_assistant_messages_pkey PRIMARY KEY (id);

CREATE INDEX group_assistant_messages_group_id_created_at_index ON public.group_assistant_messages USING btree (group_id, created_at);

ALTER TABLE ONLY public.group_assistant_messages
    ADD CONSTRAINT group_assistant_messages_group_id_foreign FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_assistant_messages
    ADD CONSTRAINT group_assistant_messages_user_id_foreign FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;
