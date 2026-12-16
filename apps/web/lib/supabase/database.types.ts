
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "arc_def_members": {
                  Row: {
                    "arc_def_id": string,"encounter_def_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "arc_def_id": string,"encounter_def_id": string,"position": number
                  }
                  Update: {
                    "arc_def_id"?: string,"encounter_def_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "arc_def_members_arc_def_id_fkey"
      columns: ["arc_def_id"]
isOneToOne: false
      referencedRelation: "arc_defs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "arc_def_members_encounter_def_id_fkey"
      columns: ["encounter_def_id"]
isOneToOne: false
      referencedRelation: "encounter_defs"
      referencedColumns: ["id"]
    }
                  ]
                },"arc_defs": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"name": string,"origin": string,"owner_id": string,"payload": NonNullable<Json>,"summary": string | null,"system_key": string,"updated_at": string,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name": string,"origin"?: string,"owner_id": string,"payload"?: NonNullable<Json>,"summary"?: string | null,"system_key": string,"updated_at"?: string,"visibility"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"origin"?: string,"owner_id"?: string,"payload"?: NonNullable<Json>,"summary"?: string | null,"system_key"?: string,"updated_at"?: string,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "arc_defs_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_arc_members": {
                  Row: {
                    "campaign_arc_id": string,"campaign_encounter_id": string,"position": number,"progress": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_arc_id": string,"campaign_encounter_id": string,"position": number,"progress"?: string
                  }
                  Update: {
                    "campaign_arc_id"?: string,"campaign_encounter_id"?: string,"position"?: number,"progress"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_arc_members_campaign_arc_id_fkey"
      columns: ["campaign_arc_id"]
isOneToOne: false
      referencedRelation: "campaign_arcs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_arc_members_campaign_encounter_id_fkey"
      columns: ["campaign_encounter_id"]
isOneToOne: false
      referencedRelation: "campaign_encounters"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_arcs": {
                  Row: {
                    "campaign_id": string,"created_at": string,"created_by": string,"deleted_at": string | null,"id": string,"name": string,"payload": NonNullable<Json>,"source_arc_def_id": string | null,"summary": string | null,"system_key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"created_by": string,"deleted_at"?: string | null,"id"?: string,"name": string,"payload"?: NonNullable<Json>,"source_arc_def_id"?: string | null,"summary"?: string | null,"system_key": string,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"created_by"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"payload"?: NonNullable<Json>,"source_arc_def_id"?: string | null,"summary"?: string | null,"system_key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_arcs_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_arcs_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_arcs_source_arc_def_id_fkey"
      columns: ["source_arc_def_id"]
isOneToOne: false
      referencedRelation: "arc_defs"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_encounters": {
                  Row: {
                    "campaign_id": string,"created_at": string,"created_by": string,"deleted_at": string | null,"id": string,"kind": string,"name": string,"payload": NonNullable<Json>,"source_encounter_def_id": string | null,"summary": string | null,"system_key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"created_by": string,"deleted_at"?: string | null,"id"?: string,"kind": string,"name": string,"payload"?: NonNullable<Json>,"source_encounter_def_id"?: string | null,"summary"?: string | null,"system_key": string,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"created_by"?: string,"deleted_at"?: string | null,"id"?: string,"kind"?: string,"name"?: string,"payload"?: NonNullable<Json>,"source_encounter_def_id"?: string | null,"summary"?: string | null,"system_key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_encounters_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_encounters_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_encounters_source_encounter_def_id_fkey"
      columns: ["source_encounter_def_id"]
isOneToOne: false
      referencedRelation: "encounter_defs"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_invites": {
                  Row: {
                    "campaign_id": string,"code_hash": string,"created_at": string,"created_by": string,"id": string,"revoked_at": string | null,"session_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"code_hash": string,"created_at"?: string,"created_by": string,"id"?: string,"revoked_at"?: string | null,"session_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"code_hash"?: string,"created_at"?: string,"created_by"?: string,"id"?: string,"revoked_at"?: string | null,"session_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_invites_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_invites_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_invites_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"campaigns": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"is_solo": boolean,"name": string,"owner_id": string,"system_key": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"is_solo"?: boolean,"name": string,"owner_id": string,"system_key": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"is_solo"?: boolean,"name"?: string,"owner_id"?: string,"system_key"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaigns_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"character_conditions": {
                  Row: {
                    "applied_by": string | null,"character_id": string,"condition_slug": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applied_by"?: string | null,"character_id": string,"condition_slug": string,"created_at"?: string
                  }
                  Update: {
                    "applied_by"?: string | null,"character_id"?: string,"condition_slug"?: string,"created_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_conditions_applied_by_fkey"
      columns: ["applied_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_conditions_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_inventory": {
                  Row: {
                    "attuned": NonNullable<Json>,"bag": NonNullable<Json>,"character_id": string,"currency": Json | null,"equipped": NonNullable<Json>,"equipped_multi": NonNullable<Json>,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "attuned"?: NonNullable<Json>,"bag"?: NonNullable<Json>,"character_id": string,"currency"?: Json | null,"equipped"?: NonNullable<Json>,"equipped_multi"?: NonNullable<Json>,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "attuned"?: NonNullable<Json>,"bag"?: NonNullable<Json>,"character_id"?: string,"currency"?: Json | null,"equipped"?: NonNullable<Json>,"equipped_multi"?: NonNullable<Json>,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_inventory_character_id_fkey"
      columns: ["character_id"]
isOneToOne: true
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_notes": {
                  Row: {
                    "author_id": string,"body": string,"character_id": string,"color": string | null,"created_at": string,"deleted_at": string | null,"id": string,"updated_at": string,"version": number,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "author_id": string,"body": string,"character_id": string,"color"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"updated_at"?: string,"version"?: number,"visibility"?: string
                  }
                  Update: {
                    "author_id"?: string,"body"?: string,"character_id"?: string,"color"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"updated_at"?: string,"version"?: number,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_notes_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_notes_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_resources": {
                  Row: {
                    "character_id": string,"current_value": number,"resource_ref": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id": string,"current_value"?: number,"resource_ref": string,"updated_at"?: string
                  }
                  Update: {
                    "character_id"?: string,"current_value"?: number,"resource_ref"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_resources_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_session_state": {
                  Row: {
                    "character_id": string,"concentrating_on": Json | null,"death_saves": Json | null,"exhaustion": number,"hp": number,"last_seq": number,"meta_points": NonNullable<Json>,"session_id": string | null,"temp_hp": number,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id": string,"concentrating_on"?: Json | null,"death_saves"?: Json | null,"exhaustion"?: number,"hp"?: number,"last_seq"?: number,"meta_points"?: NonNullable<Json>,"session_id"?: string | null,"temp_hp"?: number,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "character_id"?: string,"concentrating_on"?: Json | null,"death_saves"?: Json | null,"exhaustion"?: number,"hp"?: number,"last_seq"?: number,"meta_points"?: NonNullable<Json>,"session_id"?: string | null,"temp_hp"?: number,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_session_state_character_id_fkey"
      columns: ["character_id"]
isOneToOne: true
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_session_state_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"characters": {
                  Row: {
                    "base_stats": NonNullable<Json>,"campaign_id": string | null,"character_type": string,"created_at": string,"deleted_at": string | null,"id": string,"language": string,"name": string,"owner_id": string,"schema_version": number,"selections": NonNullable<Json>,"system_data": NonNullable<Json>,"system_key": string,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "base_stats"?: NonNullable<Json>,"campaign_id"?: string | null,"character_type"?: string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"language"?: string,"name": string,"owner_id": string,"schema_version"?: number,"selections"?: NonNullable<Json>,"system_data"?: NonNullable<Json>,"system_key": string,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "base_stats"?: NonNullable<Json>,"campaign_id"?: string | null,"character_type"?: string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"language"?: string,"name"?: string,"owner_id"?: string,"schema_version"?: number,"selections"?: NonNullable<Json>,"system_data"?: NonNullable<Json>,"system_key"?: string,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "characters_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "characters_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"encounter_defs": {
                  Row: {
                    "created_at": string,"deleted_at": string | null,"id": string,"kind": string,"name": string,"origin": string,"owner_id": string,"payload": NonNullable<Json>,"summary": string | null,"system_key": string,"updated_at": string,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"kind": string,"name": string,"origin"?: string,"owner_id": string,"payload"?: NonNullable<Json>,"summary"?: string | null,"system_key": string,"updated_at"?: string,"visibility"?: string
                  }
                  Update: {
                    "created_at"?: string,"deleted_at"?: string | null,"id"?: string,"kind"?: string,"name"?: string,"origin"?: string,"owner_id"?: string,"payload"?: NonNullable<Json>,"summary"?: string | null,"system_key"?: string,"updated_at"?: string,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "encounter_defs_owner_id_fkey"
      columns: ["owner_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"game_events": {
                  Row: {
                    "actor_id": string,"base_version": number,"campaign_id": string | null,"character_id": string,"client_created_at": string,"device_id": string,"event_type": string,"id": string,"inverse_patch": Json | null,"payload": NonNullable<Json>,"seq": number,"server_created_at": string,"session_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"base_version"?: number,"campaign_id"?: string | null,"character_id": string,"client_created_at": string,"device_id": string,"event_type": string,"id": string,"inverse_patch"?: Json | null,"payload"?: NonNullable<Json>,"seq"?: never,"server_created_at"?: string,"session_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string,"base_version"?: number,"campaign_id"?: string | null,"character_id"?: string,"client_created_at"?: string,"device_id"?: string,"event_type"?: string,"id"?: string,"inverse_patch"?: Json | null,"payload"?: NonNullable<Json>,"seq"?: never,"server_created_at"?: string,"session_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "game_events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "game_events_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"play_encounter_combatants": {
                  Row: {
                    "created_at": string,"hp": number,"id": string,"initiative": number | null,"max_hp": number,"name": string,"note": string,"play_encounter_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"hp": number,"id"?: string,"initiative"?: number | null,"max_hp": number,"name": string,"note"?: string,"play_encounter_id": string,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"hp"?: number,"id"?: string,"initiative"?: number | null,"max_hp"?: number,"name"?: string,"note"?: string,"play_encounter_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_encounter_combatants_play_encounter_id_fkey"
      columns: ["play_encounter_id"]
isOneToOne: false
      referencedRelation: "play_encounters"
      referencedColumns: ["id"]
    }
                  ]
                },"play_encounter_participants": {
                  Row: {
                    "added_at": string,"character_id": string,"initiative": number | null,"play_encounter_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"character_id": string,"initiative"?: number | null,"play_encounter_id": string
                  }
                  Update: {
                    "added_at"?: string,"character_id"?: string,"initiative"?: number | null,"play_encounter_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_encounter_participants_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounter_participants_play_encounter_id_fkey"
      columns: ["play_encounter_id"]
isOneToOne: false
      referencedRelation: "play_encounters"
      referencedColumns: ["id"]
    }
                  ]
                },"play_encounter_turns": {
                  Row: {
                    "character_id": string | null,"combatant_id": string | null,"play_encounter_id": string,"position": number,"subject_kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id"?: string | null,"combatant_id"?: string | null,"play_encounter_id": string,"position": number,"subject_kind": string
                  }
                  Update: {
                    "character_id"?: string | null,"combatant_id"?: string | null,"play_encounter_id"?: string,"position"?: number,"subject_kind"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_encounter_turns_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounter_turns_combatant_id_fkey"
      columns: ["combatant_id"]
isOneToOne: false
      referencedRelation: "play_encounter_combatants"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounter_turns_play_encounter_id_fkey"
      columns: ["play_encounter_id"]
isOneToOne: false
      referencedRelation: "play_encounters"
      referencedColumns: ["id"]
    }
                  ]
                },"play_encounters": {
                  Row: {
                    "campaign_arc_id": string | null,"campaign_encounter_id": string | null,"campaign_id": string,"closed_at": string | null,"combatant_secrets": boolean,"id": string,"kind": string,"name": string,"opened_at": string,"opened_by": string,"play_session_id": string,"status": string,"table_rev": number,"turn_index": number | null,"turn_state": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id"?: string | null,"campaign_id": string,"closed_at"?: string | null,"combatant_secrets"?: boolean,"id"?: string,"kind": string,"name": string,"opened_at"?: string,"opened_by": string,"play_session_id": string,"status"?: string,"table_rev"?: number,"turn_index"?: number | null,"turn_state"?: string
                  }
                  Update: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id"?: string | null,"campaign_id"?: string,"closed_at"?: string | null,"combatant_secrets"?: boolean,"id"?: string,"kind"?: string,"name"?: string,"opened_at"?: string,"opened_by"?: string,"play_session_id"?: string,"status"?: string,"table_rev"?: number,"turn_index"?: number | null,"turn_state"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_encounters_campaign_arc_id_fkey"
      columns: ["campaign_arc_id"]
isOneToOne: false
      referencedRelation: "campaign_arcs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounters_campaign_encounter_id_fkey"
      columns: ["campaign_encounter_id"]
isOneToOne: false
      referencedRelation: "campaign_encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounters_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounters_opened_by_fkey"
      columns: ["opened_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_encounters_play_session_id_fkey"
      columns: ["play_session_id"]
isOneToOne: false
      referencedRelation: "play_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"play_session_plan_items": {
                  Row: {
                    "campaign_arc_id": string | null,"campaign_encounter_id": string,"campaign_id": string,"created_at": string,"id": string,"play_session_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id": string,"campaign_id": string,"created_at"?: string,"id"?: string,"play_session_id": string,"position": number
                  }
                  Update: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id"?: string,"campaign_id"?: string,"created_at"?: string,"id"?: string,"play_session_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_session_plan_items_campaign_arc_id_fkey"
      columns: ["campaign_arc_id"]
isOneToOne: false
      referencedRelation: "campaign_arcs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_plan_items_campaign_encounter_id_fkey"
      columns: ["campaign_encounter_id"]
isOneToOne: false
      referencedRelation: "campaign_encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_plan_items_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_plan_items_play_session_id_fkey"
      columns: ["play_session_id"]
isOneToOne: false
      referencedRelation: "play_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"play_session_run_log": {
                  Row: {
                    "campaign_arc_id": string | null,"campaign_encounter_id": string | null,"campaign_id": string,"id": string,"kind": string,"logged_at": string,"logged_by": string,"name": string,"play_encounter_id": string | null,"play_session_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id"?: string | null,"campaign_id": string,"id"?: string,"kind": string,"logged_at"?: string,"logged_by": string,"name": string,"play_encounter_id"?: string | null,"play_session_id": string
                  }
                  Update: {
                    "campaign_arc_id"?: string | null,"campaign_encounter_id"?: string | null,"campaign_id"?: string,"id"?: string,"kind"?: string,"logged_at"?: string,"logged_by"?: string,"name"?: string,"play_encounter_id"?: string | null,"play_session_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_session_run_log_campaign_arc_id_fkey"
      columns: ["campaign_arc_id"]
isOneToOne: false
      referencedRelation: "campaign_arcs"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_run_log_campaign_encounter_id_fkey"
      columns: ["campaign_encounter_id"]
isOneToOne: false
      referencedRelation: "campaign_encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_run_log_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_run_log_logged_by_fkey"
      columns: ["logged_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_run_log_play_encounter_id_fkey"
      columns: ["play_encounter_id"]
isOneToOne: false
      referencedRelation: "play_encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_session_run_log_play_session_id_fkey"
      columns: ["play_session_id"]
isOneToOne: false
      referencedRelation: "play_sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"play_sessions": {
                  Row: {
                    "campaign_id": string,"closed_at": string | null,"id": string,"name": string,"opened_at": string,"opened_by": string,"played_on": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"closed_at"?: string | null,"id"?: string,"name": string,"opened_at"?: string,"opened_by": string,"played_on": string,"status"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"closed_at"?: string | null,"id"?: string,"name"?: string,"opened_at"?: string,"opened_by"?: string,"played_on"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "play_sessions_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "play_sessions_opened_by_fkey"
      columns: ["opened_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"display_name": string,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string,"id": string,"updated_at"?: string
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"display_name"?: string,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"roll_log": {
                  Row: {
                    "actor_id": string,"campaign_id": string | null,"character_id": string | null,"client_created_at": string,"device_id": string,"id": string,"label": string,"payload": NonNullable<Json>,"play_encounter_id": string | null,"play_session_id": string | null,"roll_kind": string,"rolled_offline": boolean,"seq": number,"server_created_at": string,"session_id": string | null,"visibility": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id": string,"campaign_id"?: string | null,"character_id"?: string | null,"client_created_at": string,"device_id"?: string,"id": string,"label"?: string,"payload"?: NonNullable<Json>,"play_encounter_id"?: string | null,"play_session_id"?: string | null,"roll_kind": string,"rolled_offline"?: boolean,"seq"?: never,"server_created_at"?: string,"session_id"?: string | null,"visibility"?: string
                  }
                  Update: {
                    "actor_id"?: string,"campaign_id"?: string | null,"character_id"?: string | null,"client_created_at"?: string,"device_id"?: string,"id"?: string,"label"?: string,"payload"?: NonNullable<Json>,"play_encounter_id"?: string | null,"play_session_id"?: string | null,"roll_kind"?: string,"rolled_offline"?: boolean,"seq"?: never,"server_created_at"?: string,"session_id"?: string | null,"visibility"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "roll_log_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roll_log_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roll_log_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roll_log_play_encounter_id_fkey"
      columns: ["play_encounter_id"]
isOneToOne: false
      referencedRelation: "play_encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roll_log_play_session_id_fkey"
      columns: ["play_session_id"]
isOneToOne: false
      referencedRelation: "play_sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "roll_log_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    }
                  ]
                },"session_members": {
                  Row: {
                    "character_id": string | null,"created_at": string,"id": string,"role": string,"session_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "character_id"?: string | null,"created_at"?: string,"id"?: string,"role": string,"session_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "character_id"?: string | null,"created_at"?: string,"id"?: string,"role"?: string,"session_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "session_members_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_members_session_id_fkey"
      columns: ["session_id"]
isOneToOne: false
      referencedRelation: "sessions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "session_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"sessions": {
                  Row: {
                    "campaign_id": string,"created_at": string,"deleted_at": string | null,"id": string,"name": string,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name": string,"status"?: string,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"deleted_at"?: string | null,"id"?: string,"name"?: string,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sessions_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "add_encounter_combatant":
{ Args: { "p_encounter_id": string,"p_max_hp": number,"p_name": string,"p_note": string }; Returns: Json
                           },
"add_encounter_participant":
{ Args: { "p_character_id": string,"p_encounter_id": string }; Returns: Json
                           },
"advance_encounter_turn":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"append_play_session_run_log":
{ Args: { "p_campaign_arc_id"?: string,"p_campaign_encounter_id"?: string,"p_kind": string,"p_name": string,"p_play_encounter_id"?: string,"p_play_session_id": string }; Returns: Json
                           },
"apply_game_event":
{ Args: { "p_base_version"?: number,"p_campaign_id"?: string,"p_character_id": string,"p_client_created_at"?: string,"p_device_id"?: string,"p_event_type": string,"p_id": string,"p_inverse_patch"?: Json,"p_payload": Json,"p_session_id"?: string }; Returns: Json
                           },
"bootstrap_solo_workspace":
{ Args: { "p_campaign_name"?: string,"p_display_name"?: string,"p_session_name"?: string,"p_system_key": string }; Returns: Json
                           },
"campaign_active_session":
{ Args: { "p_campaign_id": string }; Returns: string
                           },
"campaign_assert_player_character":
{ Args: { "p_character_id": string,"p_system_key": string,"p_user_id": string }; Returns: undefined
                           },
"campaign_invite_code_hash":
{ Args: { "p_code": string }; Returns: string
                           },
"campaign_invite_generate_code":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"can_mutate_character_session":
{ Args: { "p_character_id": string }; Returns: boolean
                           },
"can_read_character":
{ Args: { "p_character_id": string }; Returns: boolean
                           },
"character_owned_by":
{ Args: { "p_character_id": string,"p_user_id": string }; Returns: boolean
                           },
"close_play_encounter":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"close_play_session":
{ Args: { "p_play_session_id": string }; Returns: Json
                           },
"content_kind_valid":
{ Args: { "p_kind": string }; Returns: boolean
                           },
"content_origin_valid":
{ Args: { "p_origin": string }; Returns: boolean
                           },
"content_visibility_valid":
{ Args: { "p_visibility": string }; Returns: boolean
                           },
"create_arc_def":
{ Args: { "p_name": string,"p_payload"?: Json,"p_summary"?: string,"p_system_key": string }; Returns: Json
                           },
"create_campaign":
{ Args: { "p_name": string,"p_system_key": string }; Returns: Json
                           },
"create_campaign_arc":
{ Args: { "p_campaign_id": string,"p_name": string,"p_payload"?: Json,"p_source_arc_def_id"?: string,"p_summary"?: string,"p_system_key": string }; Returns: Json
                           },
"create_campaign_encounter":
{ Args: { "p_campaign_id": string,"p_kind": string,"p_name": string,"p_payload"?: Json,"p_source_encounter_def_id"?: string,"p_summary"?: string,"p_system_key": string }; Returns: Json
                           },
"create_encounter_def":
{ Args: { "p_kind": string,"p_name": string,"p_payload"?: Json,"p_summary"?: string,"p_system_key": string }; Returns: Json
                           },
"defeat_encounter_combatant":
{ Args: { "p_combatant_id": string }; Returns: Json
                           },
"fork_arc_def_to_campaign":
{ Args: { "p_arc_def_id": string,"p_campaign_id": string }; Returns: Json
                           },
"fork_campaign_encounter":
{ Args: { "p_campaign_encounter_id": string }; Returns: Json
                           },
"fork_encounter_def_to_campaign":
{ Args: { "p_campaign_id": string,"p_encounter_def_id": string }; Returns: Json
                           },
"game_apply_inverse_patch":
{ Args: { "p_actor_id": string,"p_character_id": string,"p_patch": Json }; Returns: string
                           },
"game_bool":
{ Args: { "j": Json }; Returns: boolean
                           },
"game_death_save_pips":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"game_duplicate_result":
{ Args: { "p_actor_id": string,"p_id": string }; Returns: Json
                           },
"game_ensure_inventory":
{ Args: { "p_character_id": string }; Returns: undefined
                           },
"game_get_resource":
{ Args: { "p_character_id": string,"p_ref": string }; Returns: number
                           },
"game_merge_item_charges":
{ Args: { "p_bag": Json,"p_source": Json }; Returns: Json
                           },
"game_num":
{ Args: { "j": Json }; Returns: number
                           },
"game_req_num":
{ Args: { "j": Json,"p_label": string }; Returns: number
                           },
"game_restrictive_visibility":
{ Args: { "a": string,"b": string }; Returns: string
                           },
"game_result_version":
{ Args: { "p_character_id": string,"p_event_type": string,"p_payload": Json }; Returns: number
                           },
"game_sanitize_currency":
{ Args: { "j": Json }; Returns: Json
                           },
"game_sanitize_death_saves":
{ Args: { "j": Json }; Returns: Json
                           },
"game_set_item_charges":
{ Args: { "p_bag": Json,"p_charges": Json }; Returns: Json
                           },
"game_set_meta_point":
{ Args: { "p_character_id": string,"p_ref": string,"p_value": number }; Returns: undefined
                           },
"game_set_resource":
{ Args: { "p_character_id": string,"p_ref": string,"p_value": number }; Returns: undefined
                           },
"game_write_inventory":
{ Args: { "p_character_id": string,"p_inv": Json }; Returns: undefined
                           },
"is_campaign_gm":
{ Args: { "p_campaign_id": string }; Returns: boolean
                           },
"is_campaign_member":
{ Args: { "p_campaign_id": string }; Returns: boolean
                           },
"is_campaign_owner":
{ Args: { "p_campaign_id": string }; Returns: boolean
                           },
"is_character_gm":
{ Args: { "p_character_id": string }; Returns: boolean
                           },
"is_character_owner":
{ Args: { "p_character_id": string }; Returns: boolean
                           },
"is_session_gm":
{ Args: { "p_session_id": string }; Returns: boolean
                           },
"is_session_member":
{ Args: { "p_session_id": string }; Returns: boolean
                           },
"join_campaign":
{ Args: { "p_character_id": string,"p_code": string }; Returns: Json
                           },
"leave_campaign":
{ Args: { "p_campaign_id": string }; Returns: Json
                           },
"list_play_encounter_combatants":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"lookup_campaign_invite":
{ Args: { "p_code": string }; Returns: Json
                           },
"mark_campaign_arc_member_progress":
{ Args: { "p_campaign_arc_id": string,"p_campaign_encounter_id": string,"p_progress": string }; Returns: Json
                           },
"move_encounter_participant":
{ Args: { "p_character_id": string,"p_encounter_id": string }; Returns: Json
                           },
"open_play_encounter":
{ Args: { "p_campaign_arc_id"?: string,"p_campaign_encounter_id"?: string,"p_kind": string,"p_name": string,"p_play_session_id": string }; Returns: Json
                           },
"open_play_session":
{ Args: { "p_campaign_id": string,"p_name": string,"p_played_on": string }; Returns: Json
                           },
"play_append_turn":
{ Args: { "p_character_id": string,"p_combatant_id": string,"p_encounter_id": string,"p_kind": string }; Returns: undefined
                           },
"play_fix_index_after_drop":
{ Args: { "p_encounter_id": string,"p_position": number }; Returns: undefined
                           },
"play_is_guide":
{ Args: { "p_campaign_id": string }; Returns: boolean
                           },
"play_next_turn_position":
{ Args: { "p_encounter_id": string,"p_from": number,"p_step": number }; Returns: number
                           },
"play_require_guide":
{ Args: { "p_campaign_id": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"id": string,
"is_solo": boolean,
"name": string,
"owner_id": string,
"system_key": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "campaigns"
        isOneToOne: true
        isSetofReturn: false
      } },
"play_require_open_encounter":
{ Args: { "p_encounter_id": string }; Returns: {
              "campaign_arc_id": string | null,
"campaign_encounter_id": string | null,
"campaign_id": string,
"closed_at": string | null,
"combatant_secrets": boolean,
"id": string,
"kind": string,
"name": string,
"opened_at": string,
"opened_by": string,
"play_session_id": string,
"status": string,
"table_rev": number,
"turn_index": number | null,
"turn_state": string
            }
                          SetofOptions: {
        from: "*"
        to: "play_encounters"
        isOneToOne: true
        isSetofReturn: false
      } },
"play_require_owner":
{ Args: { "p_campaign_id": string }; Returns: {
              "created_at": string,
"deleted_at": string | null,
"id": string,
"is_solo": boolean,
"name": string,
"owner_id": string,
"system_key": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "campaigns"
        isOneToOne: true
        isSetofReturn: false
      } },
"play_seed_turn_order":
{ Args: { "p_encounter_id": string }; Returns: undefined
                           },
"play_turn_position_eligible":
{ Args: { "p_encounter_id": string,"p_position": number }; Returns: boolean
                           },
"regenerate_campaign_invite":
{ Args: { "p_campaign_id": string }; Returns: Json
                           },
"remove_campaign_member":
{ Args: { "p_campaign_id": string,"p_user_id": string }; Returns: Json
                           },
"remove_encounter_combatant":
{ Args: { "p_combatant_id": string }; Returns: Json
                           },
"remove_encounter_participant":
{ Args: { "p_character_id": string,"p_encounter_id": string }; Returns: Json
                           },
"reopen_play_encounter":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"reopen_play_session":
{ Args: { "p_play_session_id": string }; Returns: Json
                           },
"restore_encounter_combatant":
{ Args: { "p_combatant_id": string }; Returns: Json
                           },
"rewind_encounter_turn":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"set_arc_def_members":
{ Args: { "p_arc_def_id": string,"p_encounter_def_ids": (string)[] }; Returns: Json
                           },
"set_campaign_arc_members":
{ Args: { "p_campaign_arc_id": string,"p_campaign_encounter_ids": (string)[] }; Returns: Json
                           },
"set_campaign_member_role":
{ Args: { "p_campaign_id": string,"p_role": string,"p_user_id": string }; Returns: Json
                           },
"set_combatant_hp":
{ Args: { "p_combatant_id": string,"p_hp": number }; Returns: Json
                           },
"set_combatant_note":
{ Args: { "p_combatant_id": string,"p_note": string }; Returns: Json
                           },
"set_encounter_combatant_secrets":
{ Args: { "p_encounter_id": string,"p_secrets": boolean }; Returns: Json
                           },
"set_encounter_initiative":
{ Args: { "p_encounter_id": string,"p_entries": Json }; Returns: Json
                           },
"set_encounter_order":
{ Args: { "p_encounter_id": string,"p_entries": Json }; Returns: Json
                           },
"set_my_campaign_character":
{ Args: { "p_campaign_id": string,"p_character_id": string }; Returns: Json
                           },
"set_play_session_plan":
{ Args: { "p_items": Json,"p_play_session_id": string }; Returns: Json
                           },
"soft_delete_arc_def":
{ Args: { "p_arc_def_id": string }; Returns: Json
                           },
"soft_delete_encounter_def":
{ Args: { "p_encounter_def_id": string }; Returns: Json
                           },
"start_encounter_turns":
{ Args: { "p_encounter_id": string }; Returns: Json
                           },
"update_arc_def":
{ Args: { "p_arc_def_id": string,"p_name": string,"p_summary"?: string }; Returns: Json
                           },
"update_campaign_arc":
{ Args: { "p_campaign_arc_id": string,"p_name": string,"p_summary"?: string }; Returns: Json
                           },
"update_campaign_encounter":
{ Args: { "p_campaign_encounter_id": string,"p_kind": string,"p_name": string,"p_summary"?: string }; Returns: Json
                           },
"update_encounter_def":
{ Args: { "p_encounter_def_id": string,"p_kind": string,"p_name": string,"p_summary"?: string }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            
          }
        }
} as const
