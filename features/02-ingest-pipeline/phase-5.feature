@ingest-pipeline @phase-5
Feature: A beginner outline for a subject with no raw material
  A learner who starts a subject from zero has no raw files. The model first
  proposes an outline of beginner topics. The learner reads it, removes what
  they do not want, and only then are cards generated. Showing the outline
  costs one model call and writes nothing.

  Scenario: An outline for a subject lists beginner topics in learning order
    Given the category networking allows generation and has no raw material
    When ingest runs with an outline request for the subject "computer networks"
    Then between 8 and 12 numbered topics are shown
    And the topics are shown in the order the model returned them
    And the standard output can be used as a topics file as it is
    And no topic is empty and no two topics are the same

  Scenario: Showing the outline writes nothing to disk
    Given the category networking allows generation and has no raw material
    When ingest runs with an outline request for the subject "computer networks"
    Then the learning directory is byte for byte the same as before
    And the category is not created if it did not exist

  Scenario: Confirming the outline generates cards for every kept topic
    Given the learner saved an outline of 4 topics to a topics file
    When ingest runs with that topics file for the category networking
    Then each of the 4 topics is generated like a single topic request
    And every written card has source llm and a question file
    And the topics are generated in the order of the file

  Scenario: Topics the learner removes are not generated
    Given the learner saved an outline of 4 topics to a topics file
    And the learner deleted 2 of the lines
    When ingest runs with that topics file for the category networking
    Then only the 2 remaining topics are generated
    And no card is written for a deleted topic

  Scenario: Running the same topics file again generates nothing new
    Given the learner already generated cards from a topics file
    When ingest runs again with the same topics file
    Then no model call is made
    And no card is written
    And it reports that every topic was generated before

  Scenario: A new category is created when the confirmed topics are generated
    Given the category networking is not configured
    And the learner saved an outline of 2 topics to a topics file
    When ingest runs with that topics file for the category networking
    Then the category networking is created and it does not require raw
    And it reports that a new category was created
    And cards are written for both topics

  Scenario: Offline outline refuses rather than guessing
    Given the machine is offline and has no local model
    When ingest runs with an outline request for the subject "computer networks"
    Then it reports that the outline needs an online model
    And no model output is invented
    And nothing is written to disk

  Scenario: An outline that would pass the daily spend limit is not requested
    Given today's spend has already reached the daily limit
    When ingest runs with an outline request for the subject "computer networks"
    Then no model call is made
    And it reports that the daily limit has been reached

  @manual
  Scenario: The outline for computer networks reads like a real beginner course
    Given a real outline was generated for the subject "網路概論"
    When the advisor reads the topics from first to last
    Then the topics go from basic to advanced
    And the first topics need no prior knowledge
    And later topics build on earlier ones
    And no major beginner area is missing
